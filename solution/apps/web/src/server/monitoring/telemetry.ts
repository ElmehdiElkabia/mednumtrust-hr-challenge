import "server-only";
import type { Database } from "@/server/db/client";
import { interactions } from "@/server/db/schema";
import type { AgentsChatResponse } from "@/types/contracts.generated";
import { redactForLog } from "@/server/security/redaction";
import { errorKind, type Logger } from "./logger";

export type InteractionRecord = typeof interactions.$inferInsert;

/**
 * Converts the AI service telemetry into sanitized columns. Only values the
 * service actually reported are kept (nothing is estimated). Free-text
 * guardrail details are redacted and truncated. In mock mode no model metrics
 * are stored at all: a stub calls no model, so any such values are synthetic.
 */
export function fromAgentTelemetry(
  t: AgentsChatResponse["telemetry"],
  workEmailDomains: string[],
  mode: "real" | "mock",
): Partial<InteractionRecord> {
  const llm = mode === "real" ? (t.llm ?? null) : null;
  const timings: Record<string, number> = {};
  for (const [k, v] of Object.entries(t.timings_ms)) {
    if (typeof v === "number" && Number.isFinite(v) && /^[a-z0-9_]{1,40}$/i.test(k)) timings[k] = v;
  }
  return {
    route: t.route,
    detectedLanguage: t.detected_language ?? null,
    modelProvider: llm?.provider ? redactForLog(llm.provider, workEmailDomains, 100) : null,
    modelName: llm?.model ? redactForLog(llm.model, workEmailDomains, 200) : null,
    llmCalls: llm?.calls ?? null,
    promptTokens: llm?.prompt_tokens ?? null,
    completionTokens: llm?.completion_tokens ?? null,
    costUsd: llm?.cost_usd ?? null,
    retrieval: t.retrieval ? { ...t.retrieval } : null,
    sqlMeta: t.sql ? { ...t.sql } : null,
    guardrails: (t.guardrails ?? []).slice(0, 50).map((g) => ({
      layer: g.layer,
      decision: g.decision,
      rule: redactForLog(g.rule, workEmailDomains, 100),
      ...(g.detail ? { detail: redactForLog(g.detail, workEmailDomains, 200) } : {}),
    })),
    timings,
  };
}

/** Best-effort insert: telemetry must never break or delay a user response with an error. */
export async function recordInteraction(db: Database, logger: Logger, record: InteractionRecord): Promise<void> {
  try {
    await db.insert(interactions).values(record);
  } catch (err) {
    logger.warn("telemetry.insert_failed", { request_id: record.requestId, kind: errorKind(err) });
  }
}
