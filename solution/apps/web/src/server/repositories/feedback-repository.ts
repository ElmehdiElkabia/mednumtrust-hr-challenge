import "server-only";
import { and, eq, or, sql } from "drizzle-orm";
import type { DbExecutor } from "@/server/db/client";
import { feedback, type Channel, type FeedbackStatus } from "@/server/db/schema";

export type FeedbackRow = typeof feedback.$inferSelect;

export type NewFeedback = {
  feedbackId: string;
  employeeId: number;
  channel: Channel;
  sessionId: string;
  conversationId: string | null;
  messageId: string | null;
  rating: number | null;
  correction: string | null;
  dedupeKey: string;
  processingStatus: FeedbackStatus;
  processingReason: string | null;
  requestId: string;
};

/**
 * Inserts feedback, or returns the existing row for an identical resubmission
 * (same dedupe key) and increments its submission counter.
 */
export async function insertOrGetFeedback(tx: DbExecutor, f: NewFeedback): Promise<{ row: FeedbackRow; inserted: boolean }> {
  const [row] = await tx
    .insert(feedback)
    .values({ ...f, processedAt: f.processingStatus === "skipped" ? sql`now()` : null })
    .onConflictDoUpdate({
      target: feedback.dedupeKey,
      set: { submissionCount: sql`${feedback.submissionCount} + 1`, updatedAt: sql`now()` },
    })
    .returning();
  if (!row) throw new Error("feedback upsert returned no row");
  return { row, inserted: row.feedbackId === f.feedbackId };
}

/**
 * Takes ownership of processing for a resubmitted feedback whose previous
 * attempt failed (or got stuck). Returns false when another request is
 * already processing it or it already has a final status.
 */
export async function claimForRetry(tx: DbExecutor, feedbackId: string, requestId: string): Promise<boolean> {
  const rows = await tx
    .update(feedback)
    .set({ processingStatus: "pending", processingReason: null, requestId, updatedAt: sql`now()` })
    .where(
      and(
        eq(feedback.feedbackId, feedbackId),
        or(
          eq(feedback.processingStatus, "failed"),
          and(eq(feedback.processingStatus, "pending"), sql`${feedback.updatedAt} < now() - interval '2 minutes'`),
        ),
      ),
    )
    .returning({ id: feedback.feedbackId });
  return rows.length === 1;
}

export async function recordOutcome(
  tx: DbExecutor,
  feedbackId: string,
  outcome: { status: FeedbackStatus; reason: string | null; knowledgeIds: string[] },
): Promise<void> {
  await tx
    .update(feedback)
    .set({
      processingStatus: outcome.status,
      processingReason: outcome.reason,
      knowledgeIds: outcome.knowledgeIds,
      updatedAt: sql`now()`,
      processedAt: outcome.status === "failed" ? null : sql`now()`,
    })
    .where(eq(feedback.feedbackId, feedbackId));
}
