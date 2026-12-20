import type { OfficialChatResponse, OfficialFeedbackResponse } from "@/types/contracts.generated";
import type { TurnError } from "./types";

/**
 * Browser calls to the Next.js backend (/api/assistant/*). The signed-in user comes from the session
 * cookie on the server: the browser never sends an employee id or a role.
 */
type Result<T> = { ok: true; data: T } | { ok: false; error: TurnError };

function errorOf(status: number): TurnError {
  if (status === 401) return "signed_out";
  if (status === 504) return "timeout";
  if (status === 400 || status === 413 || status === 415) return "rejected";
  return "unavailable";
}

async function post<T>(path: string, body: unknown): Promise<Result<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    return { ok: false, error: "unavailable" };
  }
  if (!res.ok) return { ok: false, error: errorOf(res.status) };
  try {
    return { ok: true, data: (await res.json()) as T };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

export function askAssistant(sessionId: string, message: string): Promise<Result<OfficialChatResponse>> {
  return post("/api/assistant/chat", { session_id: sessionId, message });
}

export function sendFeedback(
  sessionId: string,
  messageId: string,
  rating: 1 | -1 | null,
  correction: string | null,
): Promise<Result<OfficialFeedbackResponse>> {
  return post("/api/assistant/feedback", { session_id: sessionId, message_id: messageId, rating, correction });
}
