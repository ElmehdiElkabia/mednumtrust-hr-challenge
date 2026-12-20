import "server-only";
import { isDatabaseUnavailable } from "@/server/db/client";
import { errorKind, type Logger } from "@/server/monitoring/logger";
import { sessionTokenOf } from "@/server/auth/session-cookie";
import type { Identity } from "@/server/auth/identity";
import { AuthError, type AuthService } from "@/server/services/auth-service";
import type { createChatService } from "@/server/services/chat-service";
import type { createFeedbackService } from "@/server/services/feedback-service";
import { authErrorResponse, isCrossSite } from "./auth-handlers";
import { AppError } from "./errors";
import { errorResponse, jsonResponse, readJsonBody, requestIdOf } from "./json-route";

/**
 * Browser assistant API (/api/assistant/*). The user is the one of the server session cookie, never
 * one named in the body; the browser sends only a session_id, a message or a feedback. The official
 * jury endpoints (POST /chat, POST /feedback) are separate and unchanged.
 */
export type AssistantHandlers = Record<"chat" | "feedback", (request: Request) => Promise<Response>>;

const JSON_TYPE = /^application\/json\s*(?:;|$)/i;

export function createAssistantHandlers(deps: {
  demoMode: boolean;
  auth: AuthService;
  chat: ReturnType<typeof createChatService>;
  feedback: ReturnType<typeof createFeedbackService>;
  logger: Logger;
}): AssistantHandlers {
  const { auth, logger } = deps;

  async function run(
    request: Request,
    action: (identity: Identity, body: unknown, ctx: { requestId: string; signal: AbortSignal; startedAt: number }) => Promise<{ status: number; body: unknown }>,
  ): Promise<Response> {
    const startedAt = performance.now();
    const requestId = requestIdOf(request);
    // Browser sign-in exists only in demo mode; without it the route does not exist.
    if (!deps.demoMode) return authErrorResponse("not_found", requestId);
    if (isCrossSite(request)) return authErrorResponse("cross_site_request", requestId);
    if (!JSON_TYPE.test(request.headers.get("content-type") ?? "")) return errorResponse(new AppError("unsupported_media_type"), requestId);
    try {
      // Role and employee come from the session, checked again against the allowlist and the HRIS.
      const { user } = await auth.currentUser(sessionTokenOf(request));
      const identity: Identity = { employeeId: user.employee_id, role: user.role, channel: "web", source: "session", roleDowngraded: false };
      const body = await readJsonBody(request);
      if (request.signal.aborted) throw new AppError("invalid_request");
      const result = await action(identity, body, { requestId, signal: request.signal, startedAt });
      return jsonResponse(result.body, result.status, requestId);
    } catch (err) {
      if (err instanceof AuthError) return authErrorResponse(err.code, requestId);
      if (err instanceof AppError) return errorResponse(err, requestId);
      if (isDatabaseUnavailable(err)) {
        logger.error("db.unavailable", { request_id: requestId, kind: errorKind(err) });
        return errorResponse(new AppError("database_unavailable"), requestId);
      }
      logger.error("route.unhandled", { request_id: requestId, kind: errorKind(err) });
      return errorResponse(new AppError("internal_error"), requestId);
    }
  }

  return {
    chat: (request) => run(request, async (identity, body, ctx) => ({ status: 200, body: await deps.chat.handleSession(identity, body, ctx) })),
    feedback: (request) => run(request, async (identity, body, ctx) => {
      const result = await deps.feedback.handleSession(identity, body, ctx);
      return { status: result.status, body: result.body };
    }),
  };
}
