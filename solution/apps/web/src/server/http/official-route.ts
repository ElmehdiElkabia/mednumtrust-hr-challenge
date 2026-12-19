import "server-only";
import { getAppContext, type AppContext } from "@/server/context";
import { AppError } from "./errors";
import { errorResponse, jsonResponse, readJsonBody, requestIdOf } from "./json-route";

type Handler = (
  ctx: AppContext,
  body: unknown,
  req: { requestId: string; signal: AbortSignal; startedAt: number },
) => Promise<{ status: number; body: unknown }>;

/**
 * Shared wrapper for the official jury endpoints: request id, jury-mode gate,
 * bounded JSON parsing and sanitized errors. Business logic stays in services.
 */
export async function handleOfficial(request: Request, handler: Handler): Promise<Response> {
  const startedAt = performance.now();
  const requestId = requestIdOf(request);
  let context: AppContext;
  try {
    context = getAppContext();
  } catch {
    // Configuration diagnostics stay out of the jury response.
    return errorResponse(new AppError("internal_error"), requestId);
  }
  if (!context.config.juryMode) return errorResponse(new AppError("official_api_disabled"), requestId);
  try {
    if (request.signal.aborted) throw new AppError("invalid_request");
    const body = await readJsonBody(request);
    if (request.signal.aborted) throw new AppError("invalid_request");
    const result = await handler(context, body, { requestId, signal: request.signal, startedAt });
    return jsonResponse(result.body, result.status, requestId);
  } catch (err) {
    if (err instanceof AppError) return errorResponse(err, requestId);
    if (request.signal.aborted) return errorResponse(new AppError("invalid_request"), requestId);
    context.logger.error("route.unhandled", { request_id: requestId });
    return errorResponse(new AppError("internal_error"), requestId);
  }
}
