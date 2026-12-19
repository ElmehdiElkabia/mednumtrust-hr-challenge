import { ConfigError } from "@/config/env";
import { getAppContext } from "@/server/context";
import { checkReadiness } from "@/server/services/readiness-service";

// Readiness: database schema and AI service (mode must match OSIRIS_AI_MODE).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  let ctx;
  try {
    ctx = getAppContext();
  } catch (err) {
    const failure = err instanceof ConfigError
      ? { configuration: "fail", invalid_variables: err.variables }
      : { application: "fail" };
    return Response.json(
      { status: "not_ready", checks: { ...failure, database: "skipped", ai_service: "skipped" } },
      { status: 503, headers },
    );
  }
  const readiness = await checkReadiness(ctx, request.signal);
  return Response.json(readiness, { status: readiness.status === "ready" ? 200 : 503, headers });
}
