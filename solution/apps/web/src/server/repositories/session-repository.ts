import "server-only";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { DbExecutor } from "@/server/db/client";
import { webSessions, type BusinessRoleName, type DemoPersonaId } from "@/server/db/schema";

export type StoredSession = { employeeId: number; role: BusinessRoleName; persona: DemoPersonaId; expiresAt: Date };

export async function createSession(
  db: DbExecutor,
  s: { tokenHash: Buffer; employeeId: number; role: BusinessRoleName; persona: DemoPersonaId; ttlSeconds: number },
): Promise<Date> {
  const [row] = await db
    .insert(webSessions)
    .values({
      tokenHash: s.tokenHash,
      employeeId: s.employeeId,
      userRole: s.role,
      persona: s.persona,
      expiresAt: sql`now() + make_interval(secs => ${s.ttlSeconds})`,
    })
    .returning({ expiresAt: webSessions.expiresAt });
  return row!.expiresAt;
}

/** A session that is neither revoked nor expired (database clock). */
export async function findActiveSession(db: DbExecutor, tokenHash: Buffer): Promise<StoredSession | null> {
  const [row] = await db
    .select({ employeeId: webSessions.employeeId, role: webSessions.userRole, persona: webSessions.persona, expiresAt: webSessions.expiresAt })
    .from(webSessions)
    .where(and(eq(webSessions.tokenHash, tokenHash), isNull(webSessions.revokedAt), gt(webSessions.expiresAt, sql`now()`)))
    .limit(1);
  return row ?? null;
}

export async function revokeSession(db: DbExecutor, tokenHash: Buffer): Promise<void> {
  await db
    .update(webSessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(webSessions.tokenHash, tokenHash), isNull(webSessions.revokedAt)));
}
