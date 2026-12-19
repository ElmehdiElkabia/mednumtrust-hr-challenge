import "server-only";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { AiServiceError, isOperational, type AiService } from "@/server/ai/client";
import type { Database } from "@/server/db/client";
import { errorKind, type Logger } from "@/server/monitoring/logger";

/** Last migration this build of apps/web needs. */
export const REQUIRED_MIGRATION = "0340";

export type Readiness = {
  status: "ready" | "not_ready";
  checks: { configuration: "ok"; database: "ok" | "fail" | "schema_outdated"; ai_service: "ok" | "degraded" | "fail" | "mode_mismatch" };
  /** mock = development stub (synthetic answers); real = apps/agents. */
  ai_mode: "real" | "mock";
};

/**
 * Readiness = the dependencies needed for /chat and /feedback answer now.
 * No hosts, credentials or error texts are exposed.
 */
export async function checkReadiness(deps: { db: Database; ai: AiService; logger: Logger }, caller?: AbortSignal): Promise<Readiness> {
  const requestId = randomUUID();
  const timeout = AbortSignal.timeout(3_000);
  const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
  // pg has separate pool/statement limits. Keep the readiness response
  // bounded even when a pool checkout or dependency is stuck.
  const stopped = new Promise<null>((resolve) => {
    const stop = () => resolve(null);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  const [database, aiService] = await Promise.all([
    (async () => {
      try {
        const r = await Promise.race([
          stopped,
          deps.db.execute<{ ok: boolean }>(
            sql`SELECT EXISTS (SELECT 1 FROM osiris_meta.schema_migrations WHERE version = ${REQUIRED_MIGRATION}) AS ok`,
          ),
        ]);
        if (!r) return "fail";
        return r.rows[0]?.ok ? "ok" : "schema_outdated";
      } catch (err) {
        deps.logger.warn("ready.database_fail", { kind: errorKind(err) });
        return "fail";
      }
    })(),
    (async () => {
      try {
        const h = await Promise.race([stopped, deps.ai.health("ready", { requestId, signal })]);
        if (!h) return "fail";
        if (h.mode !== deps.ai.mode) return "mode_mismatch";
        if (!isOperational(h)) return "fail";
        return h.status === "degraded" ? "degraded" : "ok";
      } catch (err) {
        deps.logger.warn("ready.ai_fail", { kind: err instanceof AiServiceError ? err.failure : errorKind(err) });
        return "fail";
      }
    })(),
  ] as const);
  return {
    status: database === "ok" && (aiService === "ok" || aiService === "degraded") ? "ready" : "not_ready",
    checks: { configuration: "ok", database, ai_service: aiService },
    ai_mode: deps.ai.mode,
  };
}
