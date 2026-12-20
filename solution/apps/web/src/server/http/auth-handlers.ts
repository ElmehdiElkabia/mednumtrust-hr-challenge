import "server-only";
import { isDatabaseUnavailable } from "@/server/db/client";
import { errorKind, type Logger } from "@/server/monitoring/logger";
import { clearedSessionCookie, sessionCookie, sessionTokenOf } from "@/server/auth/session-cookie";
import { AuthError, type AuthService } from "@/server/services/auth-service";
import { AppError } from "./errors";
import { readJsonBody, requestIdOf } from "./json-route";

/**
 * Browser authentication API (/api/auth/*). Deliberately separate from the
 * official jury contract: own error codes, cookie identity, no body.user.
 */
const AUTH_ERRORS = {
  not_found: { status: 404, message: "Not found." },
  invalid_json: { status: 400, message: "The request body is not valid JSON." },
  invalid_request: { status: 400, message: "The request body must contain only a persona identifier." },
  invalid_persona: { status: 400, message: "Unknown demo persona." },
  unauthenticated: { status: 401, message: "Not signed in, or the session has ended." },
  forbidden_identity: { status: 403, message: "This persona is not allowed to sign in." },
  cross_site_request: { status: 403, message: "Cross-site requests are not allowed." },
  payload_too_large: { status: 413, message: "The request body is too large." },
  unsupported_media_type: { status: 415, message: "Content-Type must be application/json." },
  internal_error: { status: 500, message: "An internal error occurred." },
  database_unavailable: { status: 503, message: "The service is temporarily unavailable. Please retry." },
} as const;
export type AuthErrorCode = keyof typeof AUTH_ERRORS;

const JSON_TYPE = /^application\/json\s*(?:;|$)/i;

function respond(status: number, body: unknown, requestId: string, setCookie?: string): Response {
  const headers = new Headers({ "cache-control": "no-store", "x-request-id": requestId });
  if (setCookie) headers.append("set-cookie", setCookie);
  if (body === null) return new Response(null, { status, headers });
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

export function authErrorResponse(code: AuthErrorCode, requestId: string, setCookie?: string): Response {
  const { status, message } = AUTH_ERRORS[code];
  return respond(status, { error: { code, message, request_id: requestId, retryable: code === "database_unavailable" } }, requestId, setCookie);
}

/**
 * Login CSRF guard for state-changing requests: browsers send Sec-Fetch-Site
 * (or at least Origin). Non-browser clients send neither and are allowed.
 */
export function isCrossSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("host") ?? new URL(request.url).host;
  return !URL.canParse(origin) || new URL(origin).host !== host;
}

function isPersonaBody(body: unknown): body is { persona: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return false;
  const keys = Object.keys(body);
  const persona = (body as { persona?: unknown }).persona;
  return keys.length === 1 && keys[0] === "persona" && typeof persona === "string" && persona.length <= 32;
}

export type AuthHandlers = Record<"personas" | "login" | "me" | "logout", (request: Request) => Promise<Response>>;

export function createAuthHandlers(deps: { demoMode: boolean; cookieSecure: boolean; auth: AuthService; logger: Logger }): AuthHandlers {
  const { auth, logger } = deps;
  const cookie = { secure: deps.cookieSecure };

  async function run(request: Request, method: "GET" | "POST", action: (requestId: string) => Promise<Response>): Promise<Response> {
    const requestId = requestIdOf(request);
    // Disabled demo mode looks like a missing route; existing sessions become inert.
    if (!deps.demoMode) return authErrorResponse("not_found", requestId);
    if (method === "POST" && isCrossSite(request)) return authErrorResponse("cross_site_request", requestId);
    try {
      return await action(requestId);
    } catch (err) {
      if (err instanceof AuthError) {
        logger.info("auth.rejected", { request_id: requestId, code: err.code });
        // The previous session is already revoked: drop the cookie too.
        return authErrorResponse(err.code, requestId, clearedSessionCookie(cookie));
      }
      if (err instanceof AppError && err.code in AUTH_ERRORS) return authErrorResponse(err.code as AuthErrorCode, requestId);
      if (isDatabaseUnavailable(err)) {
        logger.error("db.unavailable", { request_id: requestId, kind: errorKind(err) });
        return authErrorResponse("database_unavailable", requestId);
      }
      logger.error("internal_error", { request_id: requestId, kind: errorKind(err) });
      return authErrorResponse("internal_error", requestId);
    }
  }

  return {
    personas: (request) =>
      run(request, "GET", async (requestId) => respond(200, { personas: await auth.listPersonas() }, requestId)),

    login: (request) =>
      run(request, "POST", async (requestId) => {
        if (!JSON_TYPE.test(request.headers.get("content-type") ?? "")) throw new AppError("unsupported_media_type");
        const body = await readJsonBody(request);
        if (!isPersonaBody(body)) throw new AppError("invalid_request");
        const { token, user, expiresAt } = await auth.login(body.persona, sessionTokenOf(request));
        logger.info("auth.login", { request_id: requestId, persona: user.persona });
        return respond(200, { user, expires_at: expiresAt.toISOString() }, requestId, sessionCookie(token, cookie));
      }),

    me: (request) =>
      run(request, "GET", async (requestId) => {
        const { user, expiresAt } = await auth.currentUser(sessionTokenOf(request));
        return respond(200, { user, expires_at: expiresAt.toISOString() }, requestId);
      }),

    logout: (request) =>
      run(request, "POST", async (requestId) => {
        await auth.logout(sessionTokenOf(request));
        logger.info("auth.logout", { request_id: requestId });
        return respond(204, null, requestId, clearedSessionCookie(cookie));
      }),
  };
}
