import "server-only";
import { sql } from "drizzle-orm";
import { boolean, customType, integer, jsonb, numeric, pgSchema, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Drizzle mapping of the tables created by the versioned SQL migrations
 * (solution/database/migrations/03*.sql). The SQL files are the
 * source of truth: Drizzle is used as a typed query builder only (no
 * drizzle-kit migrations). tests/integration/schema-drift.test.ts checks that
 * this file matches the live database.
 */
export const app = pgSchema("app");
export const monitoring = pgSchema("monitoring");

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const userPreferences = app.table("user_preferences", {
  employeeId: integer("employee_id").primaryKey(),
  answerLanguage: text("answer_language").$type<"fr" | "en" | null>(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const conversations = app.table("conversations", {
  conversationId: uuid("conversation_id").primaryKey().default(sql`gen_random_uuid()`),
  employeeId: integer("employee_id").notNull(),
  channel: text("channel").$type<Channel>().notNull(),
  sessionId: text("session_id").notNull(),
  nextSeq: integer("next_seq").notNull().default(1),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  lastMessageAt: ts("last_message_at"),
});

export type StoredSource = { source_id: string; locator: string | null };
export type StoredRetrieved = { source_id: string; chunk_id: string | null; score: number | null };

export const messages = app.table("messages", {
  messageId: uuid("message_id").primaryKey(),
  conversationId: uuid("conversation_id").notNull(),
  seq: integer("seq").notNull(),
  author: text("author").$type<"user" | "assistant">().notNull(),
  status: text("status").$type<"pending" | "completed" | "failed">().notNull(),
  userRole: text("user_role").$type<BusinessRoleName>().notNull(),
  requestId: uuid("request_id").notNull(),
  replyTo: uuid("reply_to"),
  content: text("content").notNull(),
  selectedLanguage: text("selected_language").$type<"fr" | "en" | null>(),
  route: text("route").$type<RouteName | null>(),
  refused: boolean("refused"),
  needsClarification: boolean("needs_clarification"),
  rewrittenQuestion: text("rewritten_question"),
  sqlText: text("sql_text"),
  sqlRowCount: integer("sql_row_count"),
  sources: jsonb("sources").$type<StoredSource[]>().notNull().default(sql`'[]'::jsonb`),
  retrieved: jsonb("retrieved").$type<StoredRetrieved[]>().notNull().default(sql`'[]'::jsonb`),
  errorCategory: text("error_category"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export type FeedbackStatus = "pending" | "learned" | "rejected" | "ignored" | "skipped" | "failed";

export const feedback = app.table("feedback", {
  feedbackId: uuid("feedback_id").primaryKey(),
  employeeId: integer("employee_id").notNull(),
  channel: text("channel").$type<Channel>().notNull(),
  sessionId: text("session_id").notNull(),
  conversationId: uuid("conversation_id"),
  messageId: uuid("message_id"),
  rating: numeric("rating", { mode: "number" }),
  correction: text("correction"),
  dedupeKey: text("dedupe_key").notNull(),
  submissionCount: integer("submission_count").notNull().default(1),
  processingStatus: text("processing_status").$type<FeedbackStatus>().notNull(),
  processingReason: text("processing_reason"),
  knowledgeIds: jsonb("knowledge_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  requestId: uuid("request_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  processedAt: ts("processed_at"),
});

/** Browser sessions: only the SHA-256 of the cookie token is stored (migration 0350). */
export const webSessions = app.table("web_sessions", {
  tokenHash: bytea("token_hash").primaryKey(),
  employeeId: integer("employee_id").notNull(),
  userRole: text("user_role").$type<BusinessRoleName>().notNull(),
  persona: text("persona").$type<DemoPersonaId>().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
});

export const interactions = monitoring.table("interactions", {
  interactionId: uuid("interaction_id").primaryKey().default(sql`gen_random_uuid()`),
  requestId: uuid("request_id").notNull(),
  kind: text("kind").$type<"chat" | "feedback">().notNull(),
  channel: text("channel").$type<Channel>().notNull(),
  occurredAt: ts("occurred_at").notNull().defaultNow(),
  userRole: text("user_role").$type<BusinessRoleName | null>(),
  conversationId: uuid("conversation_id"),
  messageId: uuid("message_id"),
  feedbackId: uuid("feedback_id"),
  httpStatus: smallint("http_status").notNull(),
  outcome: text("outcome").$type<InteractionOutcome>().notNull(),
  route: text("route").$type<RouteName | null>(),
  refused: boolean("refused"),
  needsClarification: boolean("needs_clarification"),
  errorCategory: text("error_category"),
  latencyMs: integer("latency_ms").notNull(),
  aiLatencyMs: integer("ai_latency_ms"),
  aiMode: text("ai_mode").$type<"real" | "mock" | null>(),
  detectedLanguage: text("detected_language").$type<"fr" | "en" | null>(),
  selectedLanguage: text("selected_language").$type<"fr" | "en" | null>(),
  modelProvider: text("model_provider"),
  modelName: text("model_name"),
  llmCalls: integer("llm_calls"),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  costUsd: numeric("cost_usd", { mode: "number" }),
  sqlRowCount: integer("sql_row_count"),
  sourcesCount: integer("sources_count"),
  retrievedCount: integer("retrieved_count"),
  retrieval: jsonb("retrieval").$type<Record<string, unknown> | null>(),
  sqlMeta: jsonb("sql_meta").$type<Record<string, unknown> | null>(),
  guardrails: jsonb("guardrails").$type<Record<string, unknown>[]>().notNull().default(sql`'[]'::jsonb`),
  outputPolicy: jsonb("output_policy").$type<Record<string, unknown>[]>().notNull().default(sql`'[]'::jsonb`),
  timings: jsonb("timings").$type<Record<string, number> | null>(),
});

export type Channel = "official_api" | "web";
export type BusinessRoleName = "employee" | "manager" | "hr_admin";
export type DemoPersonaId = "employee" | "manager" | "hr_admin";
export type RouteName = "sql" | "documents" | "hybrid" | "clarification" | "refusal" | "abstention" | "conversational";
export type InteractionOutcome =
  | "answered"
  | "refused"
  | "clarification"
  | "abstention"
  | "feedback_learned"
  | "feedback_rejected"
  | "feedback_ignored"
  | "feedback_skipped"
  | "feedback_not_processed"
  | "feedback_pending"
  | "client_error"
  | "error";
