import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { FeedbackProcessRequest, OfficialFeedbackResponse } from "@/types/contracts.generated";
import { CONTRACT_VERSION, validate } from "@/server/contracts/validators";
import { officialIdentity, type Identity } from "@/server/auth/identity";
import { AiServiceError, type AiService } from "@/server/ai/client";
import type { Database } from "@/server/db/client";
import type { FeedbackStatus, InteractionOutcome } from "@/server/db/schema";
import { AppError } from "@/server/http/errors";
import type { Logger } from "@/server/monitoring/logger";
import { recordInteraction, type InteractionRecord } from "@/server/monitoring/telemetry";
import { checkEmployee } from "@/server/repositories/identity-repository";
import { findConversation, findOwnedAnswer, getAnswerLanguage, type OwnedAnswer } from "@/server/repositories/conversation-repository";
import * as feedbackRepo from "@/server/repositories/feedback-repository";
import { redactForLog, redactForStorage } from "@/server/security/redaction";
import { LIMITS, toAppError, type RequestContext } from "./chat-service";
import { languageContext, selectLanguage } from "./language";
import { validateText } from "./request-text";

export const FEEDBACK_LIMITS = { correctionChars: 4_000, redactedChars: 8_000, ratingAbs: 10 };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type FeedbackDeps = {
  db: Database;
  ai: AiService;
  logger: Logger;
  outputPolicy: { workEmailDomains: string[] };
};

export type FeedbackResult = { status: 200 | 202; body: OfficialFeedbackResponse };

const LEARNING_OUTCOME: Record<FeedbackStatus, { http: 200 | 202; learning: OfficialFeedbackResponse["learning_status"]; outcome: InteractionOutcome }> = {
  learned: { http: 200, learning: "learned", outcome: "feedback_learned" },
  rejected: { http: 200, learning: "rejected", outcome: "feedback_rejected" },
  ignored: { http: 200, learning: "ignored", outcome: "feedback_ignored" },
  skipped: { http: 200, learning: "skipped", outcome: "feedback_skipped" },
  failed: { http: 202, learning: "not_processed", outcome: "feedback_not_processed" },
  pending: { http: 202, learning: "pending", outcome: "feedback_pending" },
};

/**
 * Official POST /feedback use case.
 *
 *  - The feedback is stored before anything else (never lost).
 *  - It is linked only to an answer of the SAME employee and session.
 *  - Linked feedback is sent synchronously to the AI service, which decides
 *    whether the correction becomes knowledge; the response is sent after
 *    that decision, so a "learned" correction is available to the next request.
 *  - A correction is data for the AI service to validate. Nothing here can
 *    change access rules, business rules or database permissions.
 *  - Identical resubmissions reuse the stored row; a failed processing is
 *    retried only when the client resubmits (no blind retries).
 */
export function createFeedbackService(deps: FeedbackDeps) {
  const { db, ai, logger } = deps;
  const domains = deps.outputPolicy.workEmailDomains;

  type Resolved = { identity: Identity; session_id: string; message_id: string | null; rating: number | null; correction: string | null };

  function officialRequest(input: unknown): Resolved {
    const parsed = validate.officialFeedbackRequest(input);
    if (!parsed.ok) throw new AppError("invalid_request", parsed.issues);
    const req = parsed.value;
    return { identity: officialIdentity(req.user), session_id: req.session_id, message_id: req.message_id ?? null,
      rating: req.rating ?? null, correction: req.correction ?? null };
  }

  return {
    /** Official POST /feedback: the identity is the jury's simulated SSO user in the body. */
    handle(input: unknown, ctx: RequestContext): Promise<FeedbackResult> {
      return run(input, ctx, "official_api", officialRequest);
    },
    /** Browser assistant: identity from the server session; the body names an answer, never a person. */
    handleSession(identity: Identity, input: unknown, ctx: RequestContext): Promise<FeedbackResult> {
      return run(input, ctx, "web", (body) => ({ ...sessionFeedbackRequest(body), identity: { ...identity, channel: "web", source: "session" } }));
    },
  };

  async function run(input: unknown, ctx: RequestContext, channel: Identity["channel"], resolve: (input: unknown) => Resolved): Promise<FeedbackResult> {
    const record: InteractionRecord = {
      requestId: ctx.requestId,
      kind: "feedback",
      channel,
      httpStatus: 200,
      outcome: "feedback_skipped",
      latencyMs: 0,
      aiMode: ai.mode,
    };
    const language = languageContext((input as { correction?: unknown } | null)?.correction);
    try {
      const req = resolve(input);
      validateText("session_id", req.session_id, LIMITS.sessionIdChars);
      const rating = req.rating;
      if (rating !== null && (!Number.isFinite(rating) || Math.abs(rating) > FEEDBACK_LIMITS.ratingAbs)) {
        throw new AppError("invalid_request", [{ path: "/rating", rule: "range" }]);
      }
      if (req.correction != null) validateText("correction", req.correction, FEEDBACK_LIMITS.correctionChars);
      // Keep the full redacted value for storage, deduplication and AI learning.
      const correction = req.correction?.trim() ? redactForStorage(req.correction, domains).text : null;
      if (correction != null) validateText("correction", correction, FEEDBACK_LIMITS.redactedChars);
      const identity = req.identity;
      record.userRole = identity.role;
      const submittedMessageId = req.message_id != null ? req.message_id.toLowerCase() : null;

      const feedbackId = randomUUID();
      const dedupeKey = createHash("sha256")
        .update(JSON.stringify([identity.employeeId, identity.channel, req.session_id, submittedMessageId, rating, correction]))
        .digest("hex");

      // Short transaction: verify identity and ownership, store the feedback.
      const stored = await db.transaction(async (tx) => {
        const employee = await checkEmployee(tx, identity.employeeId, identity.role);
        if (employee !== "active") throw new AppError("forbidden_identity");
        language.stored = await getAnswerLanguage(tx, identity.employeeId);
        let owned: OwnedAnswer | null = null;
        let conversationId: string | null = null;
        if (submittedMessageId !== null) {
          if (!UUID_RE.test(submittedMessageId)) throw new AppError("message_not_found");
          owned = await findOwnedAnswer(tx, {
            channel: identity.channel,
            sessionId: req.session_id,
            employeeId: identity.employeeId,
            messageId: submittedMessageId,
          });
          if (!owned) throw new AppError("message_not_found");
          language.conversation = owned.selectedLanguage;
          conversationId = owned.conversationId;
        } else {
          conversationId = await findConversation(tx, { channel: identity.channel, sessionId: req.session_id, employeeId: identity.employeeId });
        }
        const { row, inserted } = await feedbackRepo.insertOrGetFeedback(tx, {
          feedbackId,
          employeeId: identity.employeeId,
          channel: identity.channel,
          sessionId: req.session_id,
          conversationId,
          messageId: owned?.messageId ?? null,
          rating,
          correction,
          dedupeKey,
          processingStatus: owned ? "pending" : "skipped",
          processingReason: owned ? null : "no answer of this session to learn from",
          requestId: ctx.requestId,
        });
        let shouldProcess = inserted && owned !== null;
        let status: FeedbackStatus = row.processingStatus;
        if (!inserted && owned !== null && (status === "failed" || status === "pending")) {
          shouldProcess = await feedbackRepo.claimForRetry(tx, row.feedbackId, ctx.requestId);
          // Not claimed: another request is processing this feedback right now.
          if (!shouldProcess) status = "pending";
        }
        return { row, owned, shouldProcess, status };
      });

      record.feedbackId = stored.row.feedbackId;
      record.conversationId = stored.row.conversationId;
      record.messageId = stored.row.messageId;

      let finalStatus: FeedbackStatus = stored.status;
      if (stored.shouldProcess && stored.owned) {
        finalStatus = await process(stored.row.feedbackId, stored.owned, identity, req.session_id, rating, correction, ctx, record);
      }
      const mapped = LEARNING_OUTCOME[finalStatus];
      record.httpStatus = mapped.http;
      record.outcome = mapped.outcome;
      logger.info("feedback.completed", {
        request_id: ctx.requestId,
        feedback_id: stored.row.feedbackId,
        linked: stored.owned !== null,
        status: finalStatus,
        duplicate: stored.row.feedbackId !== feedbackId,
      });
      return { status: mapped.http, body: { ok: true, feedback_id: stored.row.feedbackId, learning_status: mapped.learning } };
    } catch (err) {
      const appError = toAppError(err, logger, ctx.requestId);
      record.httpStatus = appError.status;
      record.outcome = appError.status < 500 ? "client_error" : "error";
      record.errorCategory = appError.code;
      record.selectedLanguage = selectLanguage(language);
      throw new AppError(appError.code, appError.details, record.selectedLanguage);
    } finally {
      record.latencyMs = Math.round(performance.now() - ctx.startedAt);
      await recordInteraction(db, logger, record);
    }
  }

  async function process(
    feedbackId: string,
    owned: OwnedAnswer,
    identity: Identity,
    sessionId: string,
    rating: number | null,
    correction: string | null,
    ctx: RequestContext,
    record: InteractionRecord,
  ): Promise<FeedbackStatus> {
    const request: FeedbackProcessRequest = {
      contract_version: CONTRACT_VERSION,
      request_id: ctx.requestId,
      feedback_id: feedbackId,
      session_id: sessionId,
      user: { employee_id: identity.employeeId, role: identity.role },
      message_id: owned.messageId,
      rating,
      correction,
      original: {
        question: owned.question,
        rewritten_question: owned.rewrittenQuestion,
        answer: owned.answer,
        route: owned.route,
        sql: owned.sql,
        refused: owned.refused,
      },
    };
    try {
      const { body, latencyMs } = await ai.learnFromFeedback(request, { requestId: ctx.requestId, signal: ctx.signal });
      record.aiLatencyMs = latencyMs;
      await feedbackRepo.recordOutcome(db, feedbackId, {
        status: body.status,
        reason: body.reason ? redactForLog(body.reason, domains, 500) : null,
        knowledgeIds: body.knowledge_ids.slice(0, 50).map((id) => id.slice(0, 200)),
      });
      return body.status;
    } catch (err) {
      const category = err instanceof AiServiceError ? `ai_${err.failure}` : "internal";
      record.errorCategory = category;
      logger.warn("feedback.processing_failed", { request_id: ctx.requestId, feedback_id: feedbackId, category });
      try {
        await feedbackRepo.recordOutcome(db, feedbackId, { status: "failed", reason: category, knowledgeIds: [] });
      } catch (dbErr) {
        // Leave the row "pending"; a resubmission can claim it after 2 minutes.
        logger.warn("feedback.record_failed_error", { request_id: ctx.requestId, kind: String((dbErr as { code?: string }).code ?? "unknown") });
      }
      if (err instanceof AiServiceError && (err.failure === "request_invalid" || err.failure === "mode_mismatch")) throw err;
      return "failed";
    }
  }
}

const UUID_BODY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Browser feedback body: exactly { session_id, message_id, rating, correction }. */
export function sessionFeedbackRequest(input: unknown): Omit<{ session_id: string; message_id: string; rating: number | null; correction: string | null }, never> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new AppError("invalid_request");
  const body = input as Record<string, unknown>;
  const keys = Object.keys(body).sort().join(",");
  const valid = keys === "correction,message_id,rating,session_id" &&
    typeof body.session_id === "string" && body.session_id.length > 0 &&
    typeof body.message_id === "string" && UUID_BODY_RE.test(body.message_id) &&
    (body.rating === null || body.rating === 1 || body.rating === -1) &&
    (body.correction === null || typeof body.correction === "string");
  if (!valid) throw new AppError("invalid_request", [{ path: "/", rule: "session feedback body is { session_id, message_id, rating, correction }" }]);
  return { session_id: body.session_id as string, message_id: body.message_id as string, rating: body.rating as number | null,
    correction: body.correction as string | null };
}
