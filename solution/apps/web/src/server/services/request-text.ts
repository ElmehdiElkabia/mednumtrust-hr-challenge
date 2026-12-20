import "server-only";
import { AppError } from "@/server/http/errors";

// JSON escapes can encode NUL or lone surrogates. Neither can be persisted
// losslessly as PostgreSQL text, including when used as an ownership key.
export function invalidUnicode(value: string): boolean {
  return value.includes("\0") || /[\uD800-\uDFFF]/u.test(value);
}

/** Match JSON Schema maxLength and PostgreSQL length without normalizing IDs. */
export function validateText(field: "session_id" | "message" | "correction", value: string, limit: number): void {
  if (invalidUnicode(value)) throw new AppError("invalid_request");
  if (Array.from(value).length <= limit) return;
  if (field === "message") throw new AppError("message_too_long");
  throw new AppError("invalid_request", [{ path: "/" + field, rule: "maxLength" }]);
}
