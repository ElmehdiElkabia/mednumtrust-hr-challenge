import type { DemoRole } from "./copy";

/** Public directory fields returned by /api/auth/* (server SafeUser). */
export type DemoUser = {
  persona: string;
  role: DemoRole;
  employee_id: number;
  first_name: string;
  last_name: string;
  job_title: string | null;
  department: string | null;
  site: string | null;
};

export type PersonasResult =
  | { kind: "ok"; personas: DemoUser[] }
  /** Demo mode is off: the auth API answers 404 like a missing route. */
  | { kind: "disabled" }
  | { kind: "unavailable" };

export type LoginErrorCode = "forbidden_identity" | "invalid_persona" | "cross_site_request" | "database_unavailable" | "not_found" | "unknown";

export type LoginResult = { kind: "ok"; user: DemoUser } | { kind: "error"; code: LoginErrorCode };

type Fetch = typeof fetch;

const KNOWN_LOGIN_ERRORS = new Set<LoginErrorCode>(["forbidden_identity", "invalid_persona", "cross_site_request", "database_unavailable", "not_found"]);
const ROLES = new Set<DemoRole>(["employee", "manager", "hr_admin"]);

function isDemoUser(value: unknown): value is DemoUser {
  if (typeof value !== "object" || value === null) return false;
  const u = value as Record<string, unknown>;
  return (
    typeof u.persona === "string" &&
    typeof u.role === "string" &&
    ROLES.has(u.role as DemoRole) &&
    typeof u.employee_id === "number" &&
    typeof u.first_name === "string" &&
    typeof u.last_name === "string"
  );
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** The personas the server verified against the HRIS right now. */
export async function fetchPersonas(fetchImpl: Fetch = fetch, signal?: AbortSignal): Promise<PersonasResult> {
  let response: Response;
  try {
    response = await fetchImpl("/api/auth/personas", { cache: "no-store", credentials: "same-origin", signal });
  } catch {
    return { kind: "unavailable" };
  }
  if (response.status === 404) return { kind: "disabled" };
  if (!response.ok) return { kind: "unavailable" };
  const body = (await json(response)) as { personas?: unknown } | null;
  if (!body || !Array.isArray(body.personas)) return { kind: "unavailable" };
  return { kind: "ok", personas: body.personas.filter(isDemoUser) };
}

/** One-click demo sign-in. The body carries the persona id and nothing else. */
export async function demoLogin(persona: string, fetchImpl: Fetch = fetch): Promise<LoginResult> {
  let response: Response;
  try {
    response = await fetchImpl("/api/auth/demo-login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ persona }),
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    return { kind: "error", code: "unknown" };
  }
  const body = (await json(response)) as { user?: unknown; error?: { code?: unknown } } | null;
  if (response.ok && body && isDemoUser(body.user)) return { kind: "ok", user: body.user };
  const code = body?.error?.code;
  return { kind: "error", code: typeof code === "string" && KNOWN_LOGIN_ERRORS.has(code as LoginErrorCode) ? (code as LoginErrorCode) : "unknown" };
}

/** The signed-in persona, or null when there is no valid session (or demo mode is off). */
export async function currentUser(fetchImpl: Fetch = fetch, signal?: AbortSignal): Promise<DemoUser | null> {
  try {
    const response = await fetchImpl("/api/auth/me", { cache: "no-store", credentials: "same-origin", signal });
    if (!response.ok) return null;
    const body = (await json(response)) as { user?: unknown } | null;
    return body && isDemoUser(body.user) ? body.user : null;
  } catch {
    return null;
  }
}

/** Only the server can revoke the session and clear its HttpOnly cookie. */
export async function logout(fetchImpl: Fetch = fetch): Promise<boolean> {
  try {
    const result = await fetchImpl("/api/auth/logout", {
      method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    });
    return result.status === 204;
  } catch {
    return false;
  }
}
