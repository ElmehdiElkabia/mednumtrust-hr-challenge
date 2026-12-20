import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgTransactionConfig } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import type { ServerConfig } from "@/config/env";
import type { Logger } from "@/server/monitoring/logger";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** A database handle or an open transaction. */
export type DbExecutor = Database | Transaction;

/**
 * Client-side bound on every query. A frozen server or a silent network cut
 * never answers, so the role's server-side statement_timeout cannot fire.
 */
export const DB_QUERY_TIMEOUT_MS = 5_000;

/**
 * Connection pool for the osiris_web role (never the bootstrap superuser).
 * Statement and idle-in-transaction timeouts are also enforced by the role
 * itself (database/initialization/bootstrap.sql).
 */
export function createDatabase(
  config: ServerConfig["db"],
  logger: Logger,
  options: { queryTimeoutMs?: number } = {},
): { db: Database; pool: Pool } {
  const pool = new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    max: config.poolMax,
    connectionTimeoutMillis: 5_000,
    query_timeout: options.queryTimeoutMs ?? DB_QUERY_TIMEOUT_MS,
    keepAlive: true,
    idleTimeoutMillis: 30_000,
    application_name: "osiris-web",
  });
  pool.on("error", (err) => logger.error("db.pool_error", { kind: (err as { code?: string }).code ?? "unknown" }));
  const db = drizzle(pool, { schema });
  db.transaction = <T>(fn: (tx: Transaction) => Promise<T>, txConfig?: PgTransactionConfig) => runTransaction(pool, fn, txConfig);
  return { db, pool };
}

/**
 * Replaces drizzle's pool transaction, which never releases the connection
 * when BEGIN fails and returns it to the pool after a failed ROLLBACK, still
 * inside the old transaction. With a query timeout both happen during an
 * outage: the pool would fill with dead connections or hand a stale
 * transaction to the next request.
 */
async function runTransaction<T>(pool: Pool, fn: (tx: Transaction) => Promise<T>, config?: PgTransactionConfig): Promise<T> {
  const client = await pool.connect();
  let outage: unknown;
  let reusable = false;
  try {
    const result = await drizzle(client, { schema }).transaction(async (tx) => {
      try {
        return await fn(tx);
      } catch (err) {
        if (isDatabaseUnavailable(err)) {
          // The connection cannot roll back: close it now rather than wait for
          // ROLLBACK to time out too. PostgreSQL rolls back on disconnect.
          outage = err;
          void client.end().catch(() => undefined);
        }
        throw err;
      }
    }, config);
    reusable = true;
    return result;
  } catch (err) {
    const failure = outage ?? err; // not the ROLLBACK error on the closed connection
    reusable = !isDatabaseUnavailable(failure) && client.getTransactionStatus() === "I";
    throw failure;
  } finally {
    client.release(reusable ? undefined : new Error("discard connection"));
  }
}

/** Errors that mean "the database is not reachable or not usable right now". */
export function isDatabaseUnavailable(err: unknown): boolean {
  // Drizzle wraps driver errors: walk the cause chain.
  let current: unknown = err;
  for (let i = 0; i < 4 && current; i++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") {
      if (
        ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "EPIPE"].includes(code) ||
        code.startsWith("08") || // connection exceptions
        code === "57P01" || // admin shutdown
        code === "57P02" || // crash shutdown
        code === "57P03" || // cannot connect now
        code === "53300" // too many connections
      ) {
        return true;
      }
    }
    const msg = current instanceof Error ? current.message : "";
    if (/connection terminated|timeout exceeded when trying to connect|Query read timeout/i.test(msg)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** PostgreSQL error code of a (possibly wrapped) driver error. */
export function pgCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let i = 0; i < 3 && current; i++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
