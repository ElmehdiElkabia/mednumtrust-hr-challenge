import "server-only";
import { getAppContext } from "@/server/context";
import { authErrorResponse, type AuthHandlers } from "./auth-handlers";
import { requestIdOf } from "./json-route";

/** Next.js route glue for /api/auth/*: configuration problems stay a sanitized 500. */
export function authEndpoint(name: keyof AuthHandlers): (request: Request) => Promise<Response> {
  return async (request) => {
    let handlers: AuthHandlers;
    try {
      handlers = getAppContext().authHandlers;
    } catch {
      return authErrorResponse("internal_error", requestIdOf(request));
    }
    return handlers[name](request);
  };
}
