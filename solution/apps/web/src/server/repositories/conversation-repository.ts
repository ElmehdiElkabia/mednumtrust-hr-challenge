import "server-only";
import { randomUUID } from "node:crypto";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { DbExecutor } from "@/server/db/client";
import type { AnswerLanguage } from "@/types/contracts.generated";
import {
  conversations,
  messages,
  userPreferences,
  type BusinessRoleName,
  type Channel,
  type RouteName,
  type StoredRetrieved,
  type StoredSource,
} from "@/server/db/schema";

export type HistoryTurn = {
  selectedLanguage: AnswerLanguage;
  author: "user" | "assistant";
  content: string;
  messageId: string | null;
  rewrittenQuestion: string | null;
  route: RouteName | null;
  sql: string | null;
  refused: boolean | null;
};

/** Finds or creates the caller's conversation for this session (one per employee). */
export async function resolveConversation(
  tx: DbExecutor,
  key: { channel: Channel; sessionId: string; employeeId: number },
): Promise<string> {
  const [row] = await tx
    .insert(conversations)
    .values({ channel: key.channel, sessionId: key.sessionId, employeeId: key.employeeId })
    .onConflictDoUpdate({
      target: [conversations.channel, conversations.sessionId, conversations.employeeId],
      set: { updatedAt: sql`now()` },
    })
    .returning({ id: conversations.conversationId });
  if (!row) throw new Error("conversation upsert returned no row");
  return row.id;
}

/** Finds the caller's conversation without creating it. */
export async function findConversation(
  tx: DbExecutor,
  key: { channel: Channel; sessionId: string; employeeId: number },
): Promise<string | null> {
  const [row] = await tx
    .select({ id: conversations.conversationId })
    .from(conversations)
    .where(
      and(eq(conversations.channel, key.channel), eq(conversations.sessionId, key.sessionId), eq(conversations.employeeId, key.employeeId)),
    );
  return row?.id ?? null;
}

export type Reservation = { conversationId: string; userMessageId: string; seq: number };

/**
 * Called under the conversation row lock taken by resolveConversation. Check
 * request ids while holding that same lock, including pre-migration messages.
 * A failed attempt can reuse its question at a fresh position in the queue.
 */
export async function reserveTurn(
  tx: DbExecutor,
  m: { conversationId: string; role: BusinessRoleName; requestId: string; content: string },
): Promise<Reservation | null> {
  // The entire request budget is at most 120 s. Recover abandoned work after
  // a process crash, without letting an old worker finish a newer attempt.
  await tx.update(messages)
    .set({ status: "failed", errorCategory: "interrupted", updatedAt: sql`now()` })
    .where(and(eq(messages.conversationId, m.conversationId), eq(messages.status, "pending"),
      sql`${messages.updatedAt} < now() - interval '150 seconds'`));

  const prior = await tx.select({
    id: messages.messageId, status: messages.status, role: messages.userRole, content: messages.content,
  }).from(messages).where(and(
    eq(messages.conversationId, m.conversationId), eq(messages.requestId, m.requestId), eq(messages.author, "user"),
  )).limit(2);
  const previous = prior[0];
  if (previous && (prior.length !== 1 || previous.status !== "failed" ||
      previous.role !== m.role || previous.content !== m.content)) return null;

  const [row] = await tx.update(conversations)
    .set({ nextSeq: sql`${conversations.nextSeq} + 2`, updatedAt: sql`now()`, lastMessageAt: sql`now()` })
    .where(eq(conversations.conversationId, m.conversationId))
    .returning({ seq: sql<number>`${conversations.nextSeq} - 2` });
  if (!row) throw new Error("conversation not found while reserving a turn");
  const userMessageId = previous?.id ?? randomUUID();
  const seq = row.seq;
  if (previous) {
    await tx.update(messages).set({ seq, status: "pending", errorCategory: null, updatedAt: sql`now()` })
      .where(eq(messages.messageId, userMessageId));
  } else {
    await tx.insert(messages).values({
      messageId: userMessageId, conversationId: m.conversationId, seq, author: "user",
      status: "pending", userRole: m.role, requestId: m.requestId, content: m.content,
    });
  }
  return { conversationId: m.conversationId, userMessageId, seq };
}

export async function hasEarlierTurn(db: DbExecutor, turn: Reservation): Promise<boolean> {
  const rows = await db.select({ seq: messages.seq }).from(messages).where(and(
    eq(messages.conversationId, turn.conversationId), eq(messages.status, "pending"), lt(messages.seq, turn.seq),
  )).limit(1);
  return rows.length > 0;
}

/** Join by reply_to before limiting, including older interleaved exchanges. */
export async function recentHistory(
  tx: DbExecutor,
  conversationId: string,
  roles: BusinessRoleName[],
  maxItems: number,
  maxChars: number,
): Promise<HistoryTurn[]> {
  const q = alias(messages, "question");
  // Bound previews in Unicode characters. Never cut a SQL statement in half.
  function preview(text: string): string {
    if (text.length <= maxChars) return text;
    const points = Array.from(text.slice(0, maxChars * 2));
    return points.length <= maxChars ? text : points.slice(0, maxChars - 1).join("") + "…";
  }
  const rows = await tx.select({
    question: q.content,
    content: messages.content,
    messageId: messages.messageId,
    selectedLanguage: messages.selectedLanguage,
    rewrittenQuestion: messages.rewrittenQuestion,
    route: messages.route,
    sql: sql<string | null>`CASE WHEN length(${messages.sqlText}) <= 20000 THEN ${messages.sqlText} END`,
    refused: messages.refused,
  }).from(messages).innerJoin(q, and(eq(q.messageId, messages.replyTo), eq(q.conversationId, messages.conversationId)))
    .where(and(eq(messages.conversationId, conversationId), eq(messages.author, "assistant"), eq(q.author, "user"),
      eq(messages.status, "completed"), eq(q.status, "completed"), inArray(messages.userRole, roles), inArray(q.userRole, roles)))
    .orderBy(desc(q.seq)).limit(Math.floor(maxItems / 2));

  return rows.reverse().flatMap<HistoryTurn>(({ question, ...answer }) => [
    { author: "user", content: preview(question), messageId: null, selectedLanguage: null, rewrittenQuestion: null, route: null, sql: null, refused: null },
    { author: "assistant", ...answer, content: preview(answer.content),
      rewrittenQuestion: answer.rewrittenQuestion == null ? null : preview(answer.rewrittenQuestion) },
  ]);
}

export type AssistantMessage = {
  selectedLanguage: NonNullable<AnswerLanguage>;
  messageId: string;
  conversationId: string;
  seq: number;
  role: BusinessRoleName;
  requestId: string;
  replyTo: string;
  content: string;
  route: RouteName | null;
  refused: boolean;
  needsClarification: boolean;
  rewrittenQuestion: string | null;
  sqlText: string | null;
  sqlRowCount: number | null;
  sources: StoredSource[];
  retrieved: StoredRetrieved[];
};

/** Stores the answer and marks the question completed (same transaction). */
export async function completeExchange(tx: DbExecutor, a: AssistantMessage): Promise<void> {
  const [question] = await tx.update(messages)
    .set({ status: "completed", updatedAt: sql`now()` })
    .where(and(eq(messages.messageId, a.replyTo), eq(messages.conversationId, a.conversationId),
      eq(messages.seq, a.seq - 1), eq(messages.status, "pending"), eq(messages.requestId, a.requestId)))
    .returning({ id: messages.messageId });
  if (!question) throw new Error("turn is no longer pending");
  await tx.insert(messages).values({
    messageId: a.messageId,
    conversationId: a.conversationId,
    seq: a.seq,
    author: "assistant",
    selectedLanguage: a.selectedLanguage,
    status: "completed",
    userRole: a.role,
    requestId: a.requestId,
    replyTo: a.replyTo,
    content: a.content,
    route: a.route,
    refused: a.refused,
    needsClarification: a.needsClarification,
    rewrittenQuestion: a.rewrittenQuestion,
    sqlText: a.sqlText,
    sqlRowCount: a.sqlRowCount,
    sources: a.sources,
    retrieved: a.retrieved,
  });
}

/** Marks a question as failed so it is excluded from history. */
export async function failUserMessage(tx: DbExecutor, turn: Reservation, errorCategory: string): Promise<void> {
  await tx
    .update(messages)
    .set({ status: "failed", errorCategory, updatedAt: sql`now()` })
    .where(and(eq(messages.messageId, turn.userMessageId), eq(messages.seq, turn.seq), eq(messages.status, "pending")));
}

export type OwnedAnswer = {
  selectedLanguage: AnswerLanguage;
  conversationId: string;
  messageId: string;
  answer: string;
  route: RouteName | null;
  sql: string | null;
  refused: boolean | null;
  rewrittenQuestion: string | null;
  question: string;
};

/**
 * An assistant answer that belongs to this employee AND this session
 * (feedback ownership). Returns null for anything else, including answers of
 * other employees that reuse the same session_id.
 */
export async function findOwnedAnswer(
  tx: DbExecutor,
  key: { channel: Channel; sessionId: string; employeeId: number; messageId: string },
): Promise<OwnedAnswer | null> {
  const rows = await tx
    .select({
      conversationId: messages.conversationId,
      messageId: messages.messageId,
      answer: messages.content,
      selectedLanguage: messages.selectedLanguage,
      route: messages.route,
      sql: messages.sqlText,
      refused: messages.refused,
      rewrittenQuestion: messages.rewrittenQuestion,
      replyTo: messages.replyTo,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.conversationId, messages.conversationId))
    .where(
      and(
        eq(messages.messageId, key.messageId),
        eq(messages.author, "assistant"),
        eq(messages.status, "completed"),
        eq(conversations.channel, key.channel),
        eq(conversations.sessionId, key.sessionId),
        eq(conversations.employeeId, key.employeeId),
      ),
    );
  const answer = rows[0];
  if (!answer || !answer.replyTo) return null;
  const [question] = await tx
    .select({ content: messages.content })
    .from(messages)
    .where(and(eq(messages.messageId, answer.replyTo), eq(messages.conversationId, answer.conversationId)));
  return {
    conversationId: answer.conversationId,
    messageId: answer.messageId,
    answer: answer.answer,
    selectedLanguage: answer.selectedLanguage,
    route: answer.route,
    sql: answer.sql,
    refused: answer.refused,
    rewrittenQuestion: answer.rewrittenQuestion,
    question: question?.content ?? "",
  };
}

export async function getAnswerLanguage(tx: DbExecutor, employeeId: number): Promise<"fr" | "en" | null> {
  const [row] = await tx
    .select({ lang: userPreferences.answerLanguage })
    .from(userPreferences)
    .where(eq(userPreferences.employeeId, employeeId));
  return row?.lang ?? null;
}

export async function setAnswerLanguage(tx: DbExecutor, employeeId: number, lang: "fr" | "en" | null): Promise<void> {
  await tx
    .insert(userPreferences)
    .values({ employeeId, answerLanguage: lang })
    .onConflictDoUpdate({ target: userPreferences.employeeId, set: { answerLanguage: lang, updatedAt: sql`now()` } });
}

export type StoredExchange = {
  sessionId: string;
  question: string;
  answer: string;
  messageId: string;
  refused: boolean;
  needsClarification: boolean;
  rewrittenQuestion: string | null;
  sqlText: string | null;
  sources: StoredSource[];
  retrieved: StoredRetrieved[];
  askedAt: Date;
};

/**
 * The caller's own recent conversations on one channel, with their completed exchanges in order.
 * Always scoped to one employee; turns asked under a more privileged role are left out.
 */
export async function recentExchanges(
  db: DbExecutor,
  key: { employeeId: number; channel: Channel; since: Date },
  roles: BusinessRoleName[],
  limits: { conversations: number; exchanges: number },
): Promise<{ conversations: { sessionId: string; lastMessageAt: Date }[]; exchanges: StoredExchange[] }> {
  const recent = await db.select({ id: conversations.conversationId, sessionId: conversations.sessionId, lastMessageAt: conversations.lastMessageAt })
    .from(conversations)
    .where(and(eq(conversations.employeeId, key.employeeId), eq(conversations.channel, key.channel), sql`${conversations.lastMessageAt} >= ${key.since}`))
    .orderBy(desc(conversations.lastMessageAt)).limit(limits.conversations);
  if (recent.length === 0) return { conversations: [], exchanges: [] };
  const q = alias(messages, "question");
  const rows = await db.select({
    conversationId: messages.conversationId,
    question: q.content,
    answer: messages.content,
    messageId: messages.messageId,
    refused: messages.refused,
    needsClarification: messages.needsClarification,
    rewrittenQuestion: messages.rewrittenQuestion,
    sqlText: messages.sqlText,
    sources: messages.sources,
    retrieved: messages.retrieved,
    askedAt: q.createdAt,
  }).from(messages).innerJoin(q, and(eq(q.messageId, messages.replyTo), eq(q.conversationId, messages.conversationId)))
    .where(and(inArray(messages.conversationId, recent.map((c) => c.id)), eq(messages.author, "assistant"), eq(q.author, "user"),
      eq(messages.status, "completed"), eq(q.status, "completed"), inArray(messages.userRole, roles), inArray(q.userRole, roles)))
    .orderBy(asc(q.seq)).limit(limits.exchanges);
  const sessionOf = new Map(recent.map((c) => [c.id, c.sessionId]));
  return {
    conversations: recent.map((c) => ({ sessionId: c.sessionId, lastMessageAt: c.lastMessageAt ?? key.since })),
    exchanges: rows.map(({ conversationId, refused, needsClarification, ...row }) => ({
      ...row, sessionId: sessionOf.get(conversationId)!, refused: refused ?? false, needsClarification: needsClarification ?? false,
    })),
  };
}

/** Messages of a conversation in order (used by tests and future UI). */
export async function listMessages(tx: DbExecutor, conversationId: string) {
  return tx.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.seq));
}
