import { getAppContext } from "@/server/context";
import { authErrorResponse } from "@/server/http/auth-handlers";
import { requestIdOf } from "@/server/http/json-route";

// Browser assistant (signed-in session, OSIRIS_DEMO_MODE=true only). The user comes from the
// session cookie. Separate from the official jury endpoint POST /feedback.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let context;
  try {
    context = getAppContext();
  } catch {
    return authErrorResponse("internal_error", requestIdOf(request));
  }
  return context.assistantHandlers.feedback(request);
}
