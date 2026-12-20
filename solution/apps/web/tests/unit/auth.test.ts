import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseConfig } from "@/config/env";
import { DEMO_PERSONAS, findPersona } from "@/server/auth/personas";
import {
  clearedSessionCookie,
  hashSessionToken,
  newSessionToken,
  SESSION_COOKIE,
  sessionCookie,
  sessionTokenOf,
} from "@/server/auth/session-cookie";
import { createAuthHandlers } from "@/server/http/auth-handlers";
import { AuthError, type AuthService, type SafeUser } from "@/server/services/auth-service";
import { memoryLogger, SOLUTION_DIR } from "../support/helpers";

const USER: SafeUser = {
  persona: "manager", role: "manager", employee_id: 25, first_name: "A", last_name: "B", job_title: "T", department: "D", site: "S",
};
const TOKEN = "a".repeat(43);
const EXPIRES = new Date("2026-12-01T16:00:00.000Z");

function fakeAuth(overrides: Partial<AuthService> = {}): AuthService & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    listPersonas: vi.fn(async () => { calls.push("list"); return [USER]; }),
    login: vi.fn(async (persona: unknown, previous: string | null) => {
      calls.push(`login:${String(persona)}:${previous ?? "-"}`);
      if (persona !== "manager") throw new AuthError("invalid_persona");
      return { token: TOKEN, user: USER, expiresAt: EXPIRES };
    }),
    currentUser: vi.fn(async (token: string | null) => {
      calls.push(`me:${token ?? "-"}`);
      if (token !== TOKEN) throw new AuthError("unauthenticated");
      return { user: USER, expiresAt: EXPIRES };
    }),
    logout: vi.fn(async (token: string | null) => { calls.push(`logout:${token ?? "-"}`); }),
    ...overrides,
  };
}

function handlers(opts: { demoMode?: boolean; cookieSecure?: boolean; auth?: AuthService } = {}) {
  const auth = opts.auth ?? fakeAuth();
  const { logger, raw } = memoryLogger("debug");
  return { auth, raw, h: createAuthHandlers({ demoMode: opts.demoMode ?? true, cookieSecure: opts.cookieSecure ?? true, auth, logger }) };
}

const url = (p: string) => `http://localhost:8000/api/auth/${p}`;
const login = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(url("demo-login"), {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const withCookie = (p: string, method = "GET", token = TOKEN) =>
  new Request(url(p), { method, headers: { cookie: `other=1; ${SESSION_COOKIE}=${token}` } });

describe("demo personas", () => {
  it("match the official development personas of eval/eval_config.json", () => {
    const config = JSON.parse(readFileSync(path.join(SOLUTION_DIR, "../eval/eval_config.json"), "utf8")) as {
      personas: { dev: Record<string, number> };
    };
    expect(Object.fromEntries(DEMO_PERSONAS.map((p) => [p.id, p.employeeId]))).toEqual(config.personas.dev);
    expect(DEMO_PERSONAS.map((p) => [p.id, p.employeeId, p.role])).toEqual([
      ["employee", 35, "employee"], ["manager", 25, "manager"], ["hr_admin", 13, "hr_admin"],
    ]);
    expect(Object.isFrozen(DEMO_PERSONAS) && DEMO_PERSONAS.every(Object.isFrozen)).toBe(true);
  });

  it("resolve only exact allowlisted identifiers", () => {
    expect(findPersona("hr_admin")).toMatchObject({ employeeId: 13, role: "hr_admin" });
    for (const id of ["HR_ADMIN", " manager", "admin", "35", "constructor", "__proto__", 35, null, undefined, { id: "manager" }]) {
      expect(findPersona(id)).toBeUndefined();
    }
  });
});

describe("session cookie", () => {
  it("uses 32 random bytes and stores only a SHA-256", () => {
    const a = newSessionToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newSessionToken()).not.toBe(a);
    expect(hashSessionToken(a)).toHaveLength(32);
    expect(hashSessionToken(a).toString("utf8")).not.toContain(a);
  });

  it("sets HttpOnly, SameSite=Lax, Path, an expiry and Secure", () => {
    expect(sessionCookie(TOKEN, { secure: true })).toBe(`osiris_session=${TOKEN}; Path=/; Max-Age=28800; HttpOnly; SameSite=Lax; Secure`);
    expect(sessionCookie(TOKEN, { secure: false })).not.toContain("Secure");
    expect(clearedSessionCookie({ secure: true })).toBe("osiris_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure");
  });

  it("reads only a well-formed session token", () => {
    expect(sessionTokenOf(withCookie("me"))).toBe(TOKEN);
    expect(sessionTokenOf(new Request(url("me")))).toBeNull();
    for (const bad of ["short", `${TOKEN}x`, "a".repeat(42) + "=", "a".repeat(42) + "%"]) {
      expect(sessionTokenOf(withCookie("me", "GET", bad))).toBeNull();
    }
    expect(sessionTokenOf(new Request(url("me"), { headers: { cookie: `xosiris_session=${TOKEN}` } }))).toBeNull();
  });
});

describe("demo mode configuration", () => {
  const base = { OSIRIS_DB_PASSWORD: "dev-only-pw", OSIRIS_INTERNAL_API_TOKEN: "dev-only-token-123456" };
  it("is off and uses Secure cookies unless configured", () => {
    expect(parseConfig(base).demo).toEqual({ enabled: false, cookieSecure: true });
    expect(parseConfig({ ...base, OSIRIS_DEMO_MODE: "true", OSIRIS_SESSION_COOKIE_SECURE: "false" }).demo).toEqual({ enabled: true, cookieSecure: false });
    expect(() => parseConfig({ ...base, OSIRIS_DEMO_MODE: "yes" })).toThrow(/OSIRIS_DEMO_MODE/);
  });
});

describe("auth HTTP handlers", () => {
  it("answer 404 on every route when demo mode is disabled, without touching sessions", async () => {
    const { h, auth } = handlers({ demoMode: false });
    const responses = await Promise.all([h.personas(new Request(url("personas"))), h.login(login({ persona: "manager" })), h.me(withCookie("me")), h.logout(withCookie("logout", "POST"))]);
    for (const r of responses) {
      expect(r.status).toBe(404);
      expect(r.headers.get("set-cookie")).toBeNull();
      expect(((await r.json()) as { error: { code: string } }).error.code).toBe("not_found");
    }
    expect((auth as ReturnType<typeof fakeAuth>).calls).toEqual([]);
  });

  it("logs in with a persona identifier only and sets the session cookie", async () => {
    const { h, auth, raw } = handlers();
    const r = await h.login(login({ persona: "manager" }, { cookie: `${SESSION_COOKIE}=${"b".repeat(43)}` }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ user: USER, expires_at: EXPIRES.toISOString() });
    expect(r.headers.get("set-cookie")).toBe(sessionCookie(TOKEN, { secure: true }));
    expect(r.headers.get("cache-control")).toBe("no-store");
    // The previous session is handed to the service to be revoked.
    expect((auth as ReturnType<typeof fakeAuth>).calls).toEqual([`login:manager:${"b".repeat(43)}`]);
    expect(raw.join("\n")).not.toContain(TOKEN);
  });

  it("refuses client-supplied identity fields and other bodies", async () => {
    const { h, auth } = handlers();
    for (const body of [{ persona: "manager", role: "hr_admin" }, { persona: "manager", employee_id: 13 }, { employee_id: 13, role: "hr_admin" }, ["manager"], { persona: 25 }, "\"manager\""]) {
      const r = await h.login(login(body));
      expect([r.status, ((await r.json()) as { error: { code: string } }).error.code]).toEqual([400, "invalid_request"]);
    }
    expect((await h.login(login("{"))).status).toBe(400);
    const form = await h.login(login({ persona: "manager" }, { "content-type": "text/plain" }));
    expect([form.status, ((await form.json()) as { error: { code: string } }).error.code]).toEqual([415, "unsupported_media_type"]);
    expect((auth as ReturnType<typeof fakeAuth>).calls).toEqual([]);
  });

  it("rejects an unknown persona and clears the cookie", async () => {
    const { h } = handlers();
    const r = await h.login(login({ persona: "ceo" }));
    expect([r.status, ((await r.json()) as { error: { code: string } }).error.code]).toEqual([400, "invalid_persona"]);
    expect(r.headers.get("set-cookie")).toBe(clearedSessionCookie({ secure: true }));
  });

  it("rejects cross-site browser POSTs before any session change", async () => {
    const { h, auth } = handlers();
    const attempts = [
      h.login(login({ persona: "manager" }, { "sec-fetch-site": "cross-site" })),
      h.login(login({ persona: "manager" }, { "sec-fetch-site": "same-site" })),
      h.login(login({ persona: "manager" }, { origin: "https://evil.example" })),
      h.login(login({ persona: "manager" }, { origin: "null" })),
      h.logout(new Request(url("logout"), { method: "POST", headers: { origin: "https://evil.example", cookie: `${SESSION_COOKIE}=${TOKEN}` } })),
    ];
    for (const r of await Promise.all(attempts)) {
      expect([r.status, ((await r.json()) as { error: { code: string } }).error.code]).toEqual([403, "cross_site_request"]);
    }
    expect((auth as ReturnType<typeof fakeAuth>).calls).toEqual([]);
    const sameOrigin = await h.login(login({ persona: "manager" }, { "sec-fetch-site": "same-origin", origin: "http://localhost:8000" }));
    expect(sameOrigin.status).toBe(200);
  });

  it("returns the current user, and 401 without a valid session", async () => {
    const { h } = handlers();
    const me = await h.me(withCookie("me"));
    expect([me.status, await me.json()]).toEqual([200, { user: USER, expires_at: EXPIRES.toISOString() }]);
    for (const req of [new Request(url("me")), withCookie("me", "GET", "c".repeat(43))]) {
      const r = await h.me(req);
      expect([r.status, ((await r.json()) as { error: { code: string } }).error.code]).toEqual([401, "unauthenticated"]);
      expect(r.headers.get("set-cookie")).toBe(clearedSessionCookie({ secure: true }));
    }
  });

  it("logs out with 204 and an expired cookie, also without a session", async () => {
    const { h, auth } = handlers({ cookieSecure: false });
    const r = await h.logout(withCookie("logout", "POST"));
    expect([r.status, await r.text()]).toEqual([204, ""]);
    expect(r.headers.get("set-cookie")).toBe(clearedSessionCookie({ secure: false }));
    expect((await h.logout(new Request(url("logout"), { method: "POST" }))).status).toBe(204);
    expect((auth as ReturnType<typeof fakeAuth>).calls).toEqual([`logout:${TOKEN}`, "logout:-"]);
  });

  it("maps a database outage to 503 without details", async () => {
    const outage = Object.assign(new Error("private database details"), { code: "ECONNREFUSED" });
    const { h, raw } = handlers({ auth: fakeAuth({ listPersonas: async () => { throw outage; } }) });
    const r = await h.personas(new Request(url("personas")));
    const body = (await r.json()) as { error: { code: string; retryable: boolean } };
    expect([r.status, body.error.code, body.error.retryable]).toEqual([503, "database_unavailable", true]);
    expect(JSON.stringify(body) + raw.join("\n")).not.toContain("private database details");
  });
});
