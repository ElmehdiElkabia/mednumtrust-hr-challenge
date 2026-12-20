import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import type { AgentsChatRequest, AgentsChatResponse, AnswerLanguage, OfficialChatResponse } from "@/types/contracts.generated";
import { CONTRACT_VERSION, REFERENCE_DATE, validate } from "@/server/contracts/validators";
import { officialIdentity, visibleHistoryRoles, type Identity } from "@/server/auth/identity";
import { AiServiceError, MAX_RESPONSE_BYTES, type AiService } from "@/server/ai/client";
import { isDatabaseUnavailable, type Database } from "@/server/db/client";
import type { InteractionOutcome } from "@/server/db/schema";
import { AppError, fromAiFailure } from "@/server/http/errors";
import { errorKind, type Logger } from "@/server/monitoring/logger";
import { fromAgentTelemetry, recordInteraction, type InteractionRecord } from "@/server/monitoring/telemetry";
import { checkEmployee } from "@/server/repositories/identity-repository";
import * as conversations from "@/server/repositories/conversation-repository";
import { applyOutputPolicy, type OutputDecision } from "@/server/security/output-policy";
import { redactForStorage } from "@/server/security/redaction";
import { languageContext, selectLanguage } from "./language";
import { invalidUnicode, validateText } from "./request-text";

export const LIMITS = {
  /** Same as the internal contract (agents-chat-request message.maxLength). */
  messageChars: 8_000,
  sessionIdChars: 256,
  /** Contract maximum (history.maxItems): 10 question/answer pairs. */
  historyItems: 20,
  historyItemChars: 2_000,
};

export type ChatDeps = {
  db: Database;
  ai: AiService;
  chatTimeoutMs?: number;
  logger: Logger;
  outputPolicy: { workEmailDomains: string[]; allowedLinkHosts: string[] };
};

export type RequestContext = { requestId: string; signal?: AbortSignal; startedAt: number };

type Prepared = conversations.Reservation & {
  identity: Identity;
  storedLanguage: AnswerLanguage;
  history: conversations.HistoryTurn[];
};

function invalidText(value: string | null | undefined): boolean {
  return value != null && (invalidUnicode(value) || Buffer.byteLength(value) > MAX_RESPONSE_BYTES);
}

/**
 * Official POST /chat use case. HTTP-agnostic: returns the official response
 * or throws AppError (mapped to a sanitized non-2xx response by the route).
 * No database connection is held while the AI service is working.
 */
export function createChatService(deps: ChatDeps) {
  const { db, ai, logger } = deps;
  const domains = deps.outputPolicy.workEmailDomains;

  async function reserve(identity: Identity, sessionId: string, message: string, ctx: RequestContext) {
    return db.transaction(async (tx) => {
      const status = await checkEmployee(tx, identity.employeeId, identity.role);
      if (status !== "active") throw new AppError("forbidden_identity");
      const conversationId = await conversations.resolveConversation(tx, {
        channel: identity.channel, sessionId, employeeId: identity.employeeId,
      });
      return conversations.reserveTurn(tx, {
        conversationId, role: identity.role, requestId: ctx.requestId, content: redactForStorage(message, domains).text,
      });
    });
  }

  async function prepare(identity: Identity, turn: conversations.Reservation, signal: AbortSignal): Promise<Prepared> {
    // The pending positions are shared across gateway processes. Sleep without
    // holding a connection, then read preferences and history after prior commits.
    for (let ms = 20; await conversations.hasEarlierTurn(db, turn); ms = Math.min(ms * 2, 250)) {
      await delay(ms, undefined, { signal });
    }
    signal.throwIfAborted();
    return db.transaction(async (tx) => {
      const status = await checkEmployee(tx, identity.employeeId, identity.role);
      if (status !== "active") throw new AppError("forbidden_identity");
      const storedLanguage = await conversations.getAnswerLanguage(tx, identity.employeeId);
      const history = await conversations.recentHistory(
        tx, turn.conversationId, visibleHistoryRoles(identity.role), LIMITS.historyItems, LIMITS.historyItemChars,
      );
      return { identity, ...turn, storedLanguage, history };
    });
  }

  function buildAgentRequest(p: Prepared, sessionId: string, message: string, messageId: string, requestId: string, explicit?: AnswerLanguage): AgentsChatRequest {
    return {
      contract_version: CONTRACT_VERSION,
      request_id: requestId,
      message_id: messageId,
      channel: p.identity.channel,
      session_id: sessionId,
      user: { employee_id: p.identity.employeeId, role: p.identity.role },
      message,
      history: p.history.map((h) => ({
        role: h.author,
        content: h.content,
        message_id: h.messageId,
        rewritten_question: h.rewrittenQuestion,
        route: h.route,
        sql: h.sql,
        refused: h.refused,
      })),
      // Only a direct instruction can override the saved preference for this call.
      preferences: { answer_language: explicit ?? p.storedLanguage },
      reference_date: REFERENCE_DATE,
    };
  }

  async function persist(p: Prepared, agent: AgentsChatResponse, response: OfficialChatResponse, ctx: RequestContext, selectedLanguage: NonNullable<AnswerLanguage>) {
    const content = redactForStorage(response.answer, domains).text;
    const rewrittenQuestion = response.rewritten_question == null ? null : redactForStorage(response.rewritten_question, domains).text;
    // Output redaction can expand a response that fit the transport limit.
    if ([content, rewrittenQuestion, response.sql].some(invalidText) ||
        response.sources.some((s) => invalidText(s.source_id) || invalidText(s.locator)) ||
        response.retrieved.some((r) => invalidText(r.source_id) || invalidText(r.chunk_id))) {
      throw new AiServiceError("invalid_response");
    }
    await db.transaction(async (tx) => {
      ctx.signal?.throwIfAborted();
      await conversations.completeExchange(tx, {
        messageId: response.message_id,
        conversationId: p.conversationId,
        seq: p.seq + 1,
        role: p.identity.role,
        requestId: ctx.requestId,
        replyTo: p.userMessageId,
        content,
        selectedLanguage,
        route: agent.telemetry.route,
        refused: response.refused,
        needsClarification: response.needs_clarification,
        rewrittenQuestion,
        sqlText: response.sql,
        sqlRowCount: response.sql_result ? response.sql_result.rows.length : null,
        sources: response.sources.map((s) => ({ source_id: s.source_id, locator: s.locator ?? null })),
        retrieved: response.retrieved.map((r) => ({ source_id: r.source_id, chunk_id: r.chunk_id ?? null, score: r.score ?? null })),
      });
      const lang = agent.memory_updates.preferences?.answer_language;
      if (lang !== undefined && agent.memory_updates.preferences) {
        await conversations.setAnswerLanguage(tx, p.identity.employeeId, lang);
      }
      ctx.signal?.throwIfAborted();
    });
  }

  async function markFailed(turn: conversations.Reservation | undefined, category: string) {
    if (!turn) return;
    try {
      await conversations.failUserMessage(db, turn, category);
    } catch (err) {
      logger.warn("chat.mark_failed_error", { kind: errorKind(err) });
    }
  }

  function outcomeOf(r: OfficialChatResponse, route: string | null): InteractionOutcome {
    if (r.refused) return "refused";
    if (r.needs_clarification) return "clarification";
    if (route === "abstention") return "abstention";
    return "answered";
  }

  /** Identity, session and message of one request; throws AppError when the body is invalid. */
  type Resolved = { identity: Identity; sessionId: string; message: string };

  function officialRequest(input: unknown): Resolved {
    const parsed = validate.officialChatRequest(input);
    if (!parsed.ok) throw new AppError("invalid_request", parsed.issues);
    const req = parsed.value;
    validateText("message", req.message, LIMITS.messageChars);
    validateText("session_id", req.session_id, LIMITS.sessionIdChars);
    // Simulated SSO identity, verified against the HRIS below.
    return { identity: officialIdentity(req.user), sessionId: req.session_id, message: req.message };
  }

  return {
    /** Official POST /chat: the identity is the jury's simulated SSO user in the body. */
    handle(input: unknown, ctx: RequestContext): Promise<OfficialChatResponse> {
      return run(input, ctx, "official_api", officialRequest);
    },
    /**
     * Browser assistant: the identity comes from the server session only. The body carries a session_id
     * and a message, nothing else: an employee_id or role sent by the browser is refused, never read.
     */
    handleSession(identity: Identity, input: unknown, ctx: RequestContext): Promise<OfficialChatResponse> {
      return run(input, ctx, "web", (body) => {
        const req = sessionChatRequest(body);
        return { identity: { ...identity, channel: "web", source: "session" }, sessionId: req.session_id, message: req.message };
      });
    },
  };

  async function run(input: unknown, ctx: RequestContext, channel: Identity["channel"], resolve: (input: unknown) => Resolved): Promise<OfficialChatResponse> {
    const record: InteractionRecord = {
      requestId: ctx.requestId,
      kind: "chat",
      channel,
      httpStatus: 200,
      outcome: "answered",
      latencyMs: 0,
      aiMode: ai.mode,
    };
    let turn: conversations.Reservation | undefined;
    const caller = ctx.signal;
    const budget = AbortSignal.timeout(deps.chatTimeoutMs ?? 50_000);
    const signal = caller ? AbortSignal.any([caller, budget]) : budget;
    ctx = { ...ctx, signal };
    let decisions: OutputDecision[] = [];
    const language = languageContext((input as { message?: unknown } | null)?.message);
    try {
      // 1-4. Parse and validate the body; the identity (SSO user or server session) is verified against the HRIS.
      const req = resolve(input);
      const identity = req.identity;
      record.userRole = identity.role;
      // 5-7. Conversation, authorized history, preferences; question stored as pending.
      signal.throwIfAborted();
      const reserved = await reserve(identity, req.sessionId, req.message, ctx);
      // SQL rows are deliberately never stored. A replay cannot safely
      // reconstruct every official response, so reject duplicate IDs.
      if (!reserved) throw new AppError("invalid_request", [{ path: "/X-Request-Id", rule: "duplicate" }]);
      turn = reserved;
      record.conversationId = turn.conversationId;
      signal.throwIfAborted();
      const prepared = await prepare(identity, turn, signal);
      language.stored = prepared.storedLanguage;
      language.conversation = prepared.history.findLast((turn) => turn.selectedLanguage)?.selectedLanguage;
      signal.throwIfAborted();
      // 8-9. Stable message id generated here, echoed by the AI service.
      const messageId = randomUUID();
      record.messageId = messageId;
      const agentRequest = buildAgentRequest(prepared, req.sessionId, req.message, messageId, ctx.requestId, language.explicit);
      // 10-11. Call and validate (client validates both directions).
      const { body: agent, latencyMs } = await ai.chat(agentRequest, { requestId: ctx.requestId, signal: ctx.signal });
      signal.throwIfAborted();
      record.aiLatencyMs = latencyMs;
      Object.assign(record, fromAgentTelemetry(agent.telemetry, domains, ai.mode));
      record.selectedLanguage = selectLanguage(language, record.detectedLanguage);
      // 12. Output gate (defense in depth).
      const gated = applyOutputPolicy(agent.response, {
        ...deps.outputPolicy,
        language: record.selectedLanguage,
      });
      decisions = gated.decisions;
      const response = gated.response;
      const final = validate.officialChatResponse(response);
      if (!final.ok) throw new AiServiceError("invalid_response");
      // 13. Persist the answer (and preference updates) atomically.
      await persist(prepared, agent, response, ctx, record.selectedLanguage);
      record.outcome = outcomeOf(response, agent.telemetry.route);
      record.refused = response.refused;
      record.needsClarification = response.needs_clarification;
      record.sqlRowCount = response.sql_result ? response.sql_result.rows.length : null;
      record.sourcesCount = response.sources.length;
      record.retrievedCount = response.retrieved.length;
      logger.info("chat.completed", {
        request_id: ctx.requestId,
        message_id: messageId,
        route: agent.telemetry.route,
        refused: response.refused,
        ai_mode: ai.mode,
        ai_latency_ms: latencyMs,
        output_policy: decisions.length,
      });
      return response;
    } catch (cause) {
      // The deadline can expire while PostgreSQL is reporting an outage.
      // Only translate cancellation from throwIfAborted, the queue timer or AI client.
      const cancelled = signal.aborted && (
        cause === signal.reason ||
        (cause instanceof Error && cause.name === "AbortError" && cause.cause === signal.reason) ||
        (cause instanceof AiServiceError && cause.failure === "aborted")
      );
      const err = cancelled
        ? new AiServiceError(signal.reason === budget.reason ? "timeout" : "aborted")
        : cause;
      const appError = toAppError(err, logger, ctx.requestId);
      record.httpStatus = appError.status;
      record.outcome = appError.status < 500 ? "client_error" : "error";
      record.errorCategory = err instanceof AiServiceError ? `ai_${err.failure}` : appError.code;
      await markFailed(turn, record.errorCategory);
      record.selectedLanguage ??= selectLanguage(language);
      throw new AppError(appError.code, appError.details, record.selectedLanguage, { cause });
    } finally {
      // 14. Sanitized telemetry on every path.
      record.latencyMs = Math.round(performance.now() - ctx.startedAt);
      record.outputPolicy = decisions.map((d) => ({ rule: d.rule, action: d.action }));
      await recordInteraction(db, logger, record);
    }
  }
}

/** Browser chat body: exactly { session_id, message }. */
export function sessionChatRequest(input: unknown): { session_id: string; message: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new AppError("invalid_request");
  const keys = Object.keys(input).sort().join(",");
  const { session_id, message } = input as Record<string, unknown>;
  if (keys !== "message,session_id" || typeof session_id !== "string" || typeof message !== "string" || !session_id || !message.trim()) {
    throw new AppError("invalid_request", [{ path: "/", rule: "session chat body is { session_id, message }" }]);
  }
  validateText("message", message, LIMITS.messageChars);
  validateText("session_id", session_id, LIMITS.sessionIdChars);
  return { session_id, message };
}

export function toAppError(err: unknown, logger: Logger, requestId: string): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof AiServiceError) return fromAiFailure(err.failure);
  if (isDatabaseUnavailable(err)) {
    logger.error("db.unavailable", { request_id: requestId, kind: errorKind(err) });
    return new AppError("database_unavailable");
  }
  logger.error("internal_error", { request_id: requestId, kind: errorKind(err) });
  return new AppError("internal_error");
}
