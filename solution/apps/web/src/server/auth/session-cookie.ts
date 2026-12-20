import "server-only";
import { createHash, randomBytes } from "node:crypto";

export const SESSION_COOKIE = "osiris_session";
/** Absolute session lifetime (no sliding renewal). */
export const SESSION_TTL_SECONDS = 8 * 60 * 60;
/** 32 random bytes, base64url without padding. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Only this hash is stored: a database copy cannot be replayed as a cookie. */
export function hashSessionToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

/** The session token from the Cookie header, or null when absent or malformed. */
export function sessionTokenOf(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return TOKEN_RE.test(value) ? value : null;
  }
  return null;
}

function attributes(maxAge: number, secure: boolean): string {
  // HttpOnly: no script access. SameSite=Lax: not sent on cross-site POSTs.
  return [`Path=/`, `Max-Age=${maxAge}`, "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])].join("; ");
}

export function sessionCookie(token: string, opts: { secure: boolean }): string {
  return `${SESSION_COOKIE}=${token}; ${attributes(SESSION_TTL_SECONDS, opts.secure)}`;
}

export function clearedSessionCookie(opts: { secure: boolean }): string {
  return `${SESSION_COOKIE}=; ${attributes(0, opts.secure)}`;
}
