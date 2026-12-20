import "server-only";
import { randomUUID } from "node:crypto";
import { AppError, errorBody } from "./errors";

/** Official request bodies are small; the jury payloads are well under 8 KB. */
export const MAX_BODY_BYTES = 64 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Correlation id: a client-supplied X-Request-Id is reused only if it is a UUID. */
export function requestIdOf(request: Request): string {
  const supplied = request.headers.get("x-request-id");
  return supplied && UUID_RE.test(supplied) ? supplied.toLowerCase() : randomUUID();
}

/**
 * Content types accepted for official JSON bodies: JSON itself, a missing type,
 * and the defaults of quick manual tests (`curl -d` sends form-urlencoded,
 * fetch with a string sends text/plain). The body must still be valid JSON.
 * Anything else (multipart, XML, ...) is 415.
 */
const ACCEPTED_TYPE = /^(?:application\/(?:[\w.+-]+\+)?json|text\/plain|application\/x-www-form-urlencoded)\s*(?:;|$)/i;

/** Reads a JSON body with a hard size limit (streamed, not trusted Content-Length). */
export async function readJsonBody(request: Request): Promise<unknown> {
  const type = request.headers.get("content-type")?.trim();
  if (type && !ACCEPTED_TYPE.test(type)) throw new AppError("unsupported_media_type");
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new AppError("payload_too_large");
  if (!request.body) throw new AppError("invalid_json");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new AppError("payload_too_large");
    }
    chunks.push(value);
  }
  try {
    // Reject malformed bytes instead of replacing part of a session identifier.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    return JSON.parse(text);
  } catch {
    throw new AppError("invalid_json");
  }
}

export function jsonResponse(body: unknown, status: number, requestId: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-request-id": requestId,
    },
  });
}

export function errorResponse(err: AppError, requestId: string): Response {
  return jsonResponse(errorBody(err, requestId), err.status, requestId);
}
