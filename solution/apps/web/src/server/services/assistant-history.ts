import "server-only";
import type { AssistantTurn, ConversationSummary } from "@/components/assistant/types";
import { visibleHistoryRoles } from "@/server/auth/identity";
import type { Database } from "@/server/db/client";
import { recentExchanges } from "@/server/repositories/conversation-repository";
import type { SafeUser } from "./auth-service";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The signed-in user's assistant conversations of the last seven days, as stored by the gateway
 * (app.conversations, app.messages). Query results are not stored, so an earlier SQL answer shows its
 * query without the table.
 */
export async function assistantHistory(db: Database, user: SafeUser, now = new Date()): Promise<{
  conversations: ConversationSummary[];
  turnsByConversation: Record<string, AssistantTurn[]>;
}> {
  const { conversations, exchanges } = await recentExchanges(
    db,
    { employeeId: user.employee_id, channel: "web", since: new Date(now.getTime() - WEEK_MS) },
    visibleHistoryRoles(user.role),
    { conversations: 20, exchanges: 400 },
  );
  const turnsByConversation: Record<string, AssistantTurn[]> = {};
  for (const x of exchanges) {
    (turnsByConversation[x.sessionId] ??= []).push({
      id: `m-${x.messageId}`,
      question: x.question,
      response: {
        answer: x.answer,
        refused: x.refused,
        needs_clarification: x.needsClarification,
        sql: x.sqlText,
        sql_result: null,
        sources: x.sources.map((source) => ({ source_id: source.source_id, locator: source.locator })),
        retrieved: x.retrieved,
        rewritten_question: x.rewrittenQuestion,
        message_id: x.messageId,
      },
    });
  }
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const summaries = conversations
    .filter((c) => turnsByConversation[c.sessionId]?.length)
    .map<ConversationSummary>((c) => {
      const first = turnsByConversation[c.sessionId]![0]!.question;
      return {
        id: c.sessionId,
        title: first.length > 60 ? `${first.slice(0, 57)}…` : first,
        group: c.lastMessageAt >= startOfDay ? "today" : "week",
      };
    });
  return { conversations: summaries, turnsByConversation };
}
