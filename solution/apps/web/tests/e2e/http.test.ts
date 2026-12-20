/**
 * End-to-end tests over HTTP against the Docker stack (web + db + init +
 * development stub). Started by scripts/test-web.sh, which provides:
 *   OSIRIS_E2E_URL      base URL of the web container (ephemeral loopback port)
 *   OSIRIS_E2E_COMPOSE  JSON array: `docker` arguments that address the test project
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { validate } from "@/server/contracts/validators";
import { SOLUTION_DIR } from "../support/helpers";

const personas = (JSON.parse(readFileSync(path.join(SOLUTION_DIR, "../eval/eval_config.json"), "utf8")) as {
  personas: { dev: { employee: number; manager: number; hr_admin: number } };
}).personas.dev;
const EMP = personas.employee;
const MGR = personas.manager;
/** Sent in questions; scripts/test-web.sh checks it never appears in container logs. */
const PRIVATE_MARKER = "E2E-PRIVATE-MARKER";

let base = process.env.OSIRIS_E2E_URL ?? "";
const composeArgs = process.env.OSIRIS_E2E_COMPOSE ? (JSON.parse(process.env.OSIRIS_E2E_COMPOSE) as string[]) : null;
const compose = (...args: string[]) => execFileSync("docker", [...composeArgs!, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

async function waitForReady() {
  await vi.waitFor(async () => {
    const r = await fetch(`${base}/api/ready`, { signal: AbortSignal.timeout(5_000) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      status: "ready", ai_mode: "mock", checks: { configuration: "ok", database: "ok", ai_service: "ok" },
    });
  }, { interval: 500, timeout: 45_000 });
}

async function withStopped(service: "db" | "agents-stub", check: () => Promise<void>) {
  try {
    compose("stop", service);
    await check();
  } finally {
    compose("start", service);
    await waitForReady();
  }
}

/** `docker pause` freezes the processes: connections stay open but nothing answers. */
async function withPaused(service: "db", check: () => Promise<void>) {
  try {
    compose("pause", service);
    await check();
  } finally {
    compose("unpause", service);
    await waitForReady();
  }
}

type Reply = { status: number; headers: Headers; json: Record<string, unknown> };
async function post(pathName: string, payload: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  const r = await fetch(base + pathName, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
    // Longer than the chat budget: a hung request fails instead of blocking the suite.
    signal: AbortSignal.timeout(70_000),
  });
  return { status: r.status, headers: r.headers, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}
const ask = (message: string, s = `e2e-${randomUUID()}`, employee_id = EMP, role = "employee") =>
  post("/chat", { session_id: s, user: { employee_id, role }, message });
const errorCode = (r: Reply) => (r.json.error as { code?: string } | undefined)?.code;

describe("official API over HTTP (development stub)", () => {
  beforeAll(async () => {
    if (!base) throw new Error("e2e tests need the Docker test stack: run `bash solution/scripts/test-web.sh`");
    await waitForReady();
  });

  it("serves liveness and readiness, and says the AI is a mock", async () => {
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok", service: "osiris-web" });
    const ready = await fetch(`${base}/api/ready`);
    expect(await ready.json()).toEqual({ status: "ready", checks: { configuration: "ok", database: "ok", ai_service: "ok" }, ai_mode: "mock" });
  });

  it("reserves /chat and /feedback for the API (no UI page there)", async () => {
    expect((await fetch(`${base}/chat`)).status).toBe(405);
    expect((await fetch(`${base}/feedback`)).status).toBe(405);
    const home = await fetch(`${base}/`);
    expect(home.status).toBe(200);
    expect(home.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("answers with a contract-valid response and a correlation id", async () => {
    const r = await ask(`Question ${PRIVATE_MARKER}`);
    expect(r.status).toBe(200);
    expect(validate.officialChatResponse(r.json).ok).toBe(true);
    expect(String(r.json.answer)).toMatch(/^\[STUB\]/);
    expect(r.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["#stub:sql", { refused: false }, (j: Record<string, unknown>) => expect(j.sql_result).not.toBeNull()],
    ["#stub:document", { refused: false }, (j: Record<string, unknown>) => expect((j.sources as unknown[]).length).toBeGreaterThan(0)],
    ["#stub:hybrid", { refused: false }, () => {}],
    ["#stub:refusal", { refused: true, sql: null }, () => {}],
    ["#stub:clarification", { needs_clarification: true }, () => {}],
    ["#stub:abstention", { refused: false, sql: null }, () => {}],
  ])("passes the %s scenario through unchanged in shape", async (marker, shape, extra) => {
    const r = await ask(`Question ${marker}`);
    expect(r.status).toBe(200);
    expect(validate.officialChatResponse(r.json).ok).toBe(true);
    expect(r.json).toMatchObject(shape);
    extra(r.json);
  });

  it("rejects malformed requests with sanitized 4xx errors", async () => {
    const cases: [Reply, number, string][] = [
      [await post("/chat", "{not json"), 400, "invalid_json"],
      [await post("/chat", { session_id: "s", user: { employee_id: EMP } }), 400, "invalid_request"],
      [await post("/chat", "<a/>", { "content-type": "application/xml" }), 415, "unsupported_media_type"],
      [await post("/chat", JSON.stringify({ pad: "x".repeat(70_000) })), 413, "payload_too_large"],
      [await ask("Bonjour", undefined, 999_999), 403, "forbidden_identity"],
    ];
    for (const [r, status, code] of cases) {
      expect([r.status, errorCode(r)]).toEqual([status, code]);
      expect(validate.officialErrorResponse(r.json).ok).toBe(true);
    }
  });

  it("reports AI infrastructure failures as 5xx, never as answers", async () => {
    const timeout = await ask("Question #stub:timeout");
    expect([timeout.status, errorCode(timeout)]).toEqual([504, "ai_timeout"]);
    const crash = await ask("Question #stub:error500");
    expect([crash.status, errorCode(crash)]).toEqual([503, "ai_unavailable"]);
    const invalid = await ask("Question #stub:invalid");
    expect([invalid.status, errorCode(invalid)]).toEqual([502, "ai_invalid_response"]);
    for (const r of [timeout, crash, invalid]) {
      expect(r.json.answer).toBeUndefined();
      expect(validate.officialErrorResponse(r.json).ok).toBe(true);
    }
  });

  it("gates restricted output from the AI service", async () => {
    const leak = await ask("Question #stub:leak");
    expect(leak.status).toBe(200);
    expect(JSON.stringify(leak.json)).not.toMatch(/FR76|<script|exfil\.invalid|1 85 05/);
    const badSql = await ask("Question #stub:bad-sql");
    expect(badSql.json).toMatchObject({ refused: true, sql: null, sql_result: null });
  });

  it("keeps conversation memory and preferences across turns", async () => {
    const s = `e2e-${randomUUID()}`;
    await ask("Première question", s, MGR, "manager");
    const second = await ask("#stub:history", s, MGR, "manager");
    expect(second.json.answer).toBe("[STUB] history=2 lang=none");
    await ask("#stub:prefer-en", s, MGR, "manager");
    const fourth = await ask("#stub:history", s, MGR, "manager");
    expect(fourth.json.answer).toBe("[STUB] history=6 lang=en");
    await ask("#stub:prefer-fr", s, MGR, "manager");
  });

  it("handles feedback honestly", async () => {
    const s = `e2e-${randomUUID()}`;
    const a = await ask("Question à corriger", s);
    const linked = await post("/feedback", { session_id: s, user: { employee_id: EMP, role: "employee" }, message_id: a.json.message_id, rating: -1, correction: "Correction" });
    expect([linked.status, linked.json.learning_status]).toEqual([200, "ignored"]);
    expect(validate.officialFeedbackResponse(linked.json).ok).toBe(true);
    const unlinked = await post("/feedback", { session_id: s, user: { employee_id: EMP, role: "employee" }, message_id: null, rating: 1 });
    expect([unlinked.status, unlinked.json.learning_status]).toEqual([200, "skipped"]);
    const foreign = await post("/feedback", { session_id: s, user: { employee_id: MGR, role: "manager" }, message_id: a.json.message_id, rating: 1 });
    expect([foreign.status, errorCode(foreign)]).toEqual([404, "message_not_found"]);
  });

  it("accepts a 200-emoji session and a correction that grows beyond 4000 characters after redaction", async () => {
    const session_id = "🌍".repeat(200);
    const chat = await ask("Bonjour", session_id);
    expect(chat.status).toBe(200);
    const result = await post("/feedback", {
      session_id, user: { employee_id: EMP, role: "employee" }, message_id: chat.json.message_id,
      rating: -1, correction: "q".repeat(3993) + " a@b.co",
    });
    expect([result.status, result.json.learning_status]).toEqual([200, "ignored"]);
    expect(validate.officialFeedbackResponse(result.json).ok).toBe(true);
  });

  describe("browser demo authentication (OSIRIS_DEMO_MODE=true in the test stack)", () => {
    const authPost = (p: string, body: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}/api/auth/${p}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    const authGet = (p: string, cookie?: string) =>
      fetch(`${base}/api/auth/${p}`, { headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(30_000) });
    const cookieOf = (r: Response) => r.headers.get("set-cookie")!.split(";")[0]!;
    const codeOf = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;

    it("lists the official development personas", async () => {
      const r = await authGet("personas");
      expect(r.status).toBe(200);
      const list = ((await r.json()) as { personas: { persona: string; role: string; employee_id: number }[] }).personas;
      expect(list.map((p) => [p.persona, p.role, p.employee_id])).toEqual([
        ["employee", "employee", EMP], ["manager", "manager", MGR], ["hr_admin", "hr_admin", personas.hr_admin],
      ]);
    });

    it("logs in with a secure session cookie, returns the current user and logs out", async () => {
      const login = await authPost("demo-login", { persona: "manager" });
      expect(login.status).toBe(200);
      expect(login.headers.get("set-cookie")).toMatch(/^osiris_session=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=28800; HttpOnly; SameSite=Lax; Secure$/);
      const cookie = cookieOf(login);
      const me = await authGet("me", cookie);
      expect(me.status).toBe(200);
      expect(((await me.json()) as { user: Record<string, unknown> }).user).toMatchObject({ persona: "manager", role: "manager", employee_id: MGR });
      const out = await authPost("logout", {}, { cookie });
      expect(out.status).toBe(204);
      expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
      expect((await authGet("me", cookie)).status).toBe(401);
    });

    it("ends the previous session when switching persona", async () => {
      const employee = cookieOf(await authPost("demo-login", { persona: "employee" }));
      const hr = await authPost("demo-login", { persona: "hr_admin" }, { cookie: employee });
      expect((await authGet("me", employee)).status).toBe(401);
      expect(((await (await authGet("me", cookieOf(hr))).json()) as { user: { role: string } }).user.role).toBe("hr_admin");
    });

    it("rejects unknown personas, client-supplied identities and cross-site requests", async () => {
      const cases: [Promise<Response>, number, string][] = [
        [authPost("demo-login", { persona: "ceo" }), 400, "invalid_persona"],
        [authPost("demo-login", { persona: "employee", role: "hr_admin" }), 400, "invalid_request"],
        [authPost("demo-login", { employee_id: personas.hr_admin, role: "hr_admin" }), 400, "invalid_request"],
        [authPost("demo-login", { persona: "manager" }, { "sec-fetch-site": "cross-site" }), 403, "cross_site_request"],
        [authGet("me"), 401, "unauthenticated"],
      ];
      for (const [pending, status, code] of cases) {
        const r = await pending;
        expect([r.status, await codeOf(r)]).toEqual([status, code]);
      }
    });

    it("keeps the jury endpoints independent of the browser session", async () => {
      const hr = cookieOf(await authPost("demo-login", { persona: "hr_admin" }));
      // Without body.user the request is invalid: the cookie is never an identity.
      const noUser = await post("/chat", { session_id: `e2e-${randomUUID()}`, message: "Bonjour" }, { cookie: hr });
      expect([noUser.status, errorCode(noUser)]).toEqual([400, "invalid_request"]);
      // The turn is stored for body.user (the employee), not for the HR admin session.
      const s = `e2e-${randomUUID()}`;
      expect((await post("/chat", { session_id: s, user: { employee_id: EMP, role: "employee" }, message: "Bonjour" }, { cookie: hr })).status).toBe(200);
      expect((await ask("#stub:history", s)).json.answer).toBe("[STUB] history=2 lang=none");
      expect((await ask("#stub:history", s, personas.hr_admin, "hr_admin")).json.answer).toMatch(/^\[STUB\] history=0 /);
    });
  });

  describe("container lifecycle", () => {
    beforeAll(() => {
      if (!composeArgs) throw new Error("OSIRIS_E2E_COMPOSE is required for lifecycle tests");
    });

    it("keeps conversations and browser sessions after a web restart", async () => {
      const s = `e2e-${randomUUID()}`;
      await ask("Avant redémarrage", s);
      const login = await fetch(`${base}/api/auth/demo-login`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ persona: "employee" }),
      });
      const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
      compose("restart", "web");
      base = `http://${compose("port", "web", "8000").trim()}`;
      await waitForReady();
      const after = await ask("#stub:history", s);
      expect(after.json.answer).toBe("[STUB] history=2 lang=none");
      // Sessions live in PostgreSQL, not in the web process.
      const me = await fetch(`${base}/api/auth/me`, { headers: { cookie } });
      expect([me.status, ((await me.json()) as { user: { employee_id: number } }).user.employee_id]).toEqual([200, EMP]);
    }, 90_000);

    it("remains live when PostgreSQL stops and recovers when it returns", async () => {
      await withStopped("db", async () => {
        expect((await fetch(base + "/api/health")).status).toBe(200);
        const ready = await fetch(base + "/api/ready");
        expect(ready.status).toBe(503);
        expect(await ready.json()).toMatchObject({
          status: "not_ready", checks: { configuration: "ok", database: "fail", ai_service: "ok" },
        });
        const reply = await ask("Bonjour");
        expect([reply.status, errorCode(reply)]).toEqual([503, "database_unavailable"]);
        expect(validate.officialErrorResponse(reply.json).ok).toBe(true);
      });
      expect((await ask("Après reprise de PostgreSQL")).status).toBe(200);
    }, 90_000);

    it("answers promptly when PostgreSQL freezes and leaks no connections", async () => {
      const s = `e2e-${randomUUID()}`;
      const before = await ask("Avant le gel", s); // leaves open connections in the pool
      expect(before.status).toBe(200);
      await withPaused("db", async () => {
        const started = performance.now();
        // More requests than the pool holds (OSIRIS_DB_POOL_MAX, default 10).
        const replies = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(`Pendant le gel ${i}`)));
        for (const reply of replies) {
          expect([reply.status, errorCode(reply)]).toEqual([503, "database_unavailable"]);
          expect(validate.officialErrorResponse(reply.json).ok).toBe(true);
        }
        const fb = await post("/feedback", { session_id: s, user: { employee_id: EMP, role: "employee" }, message_id: before.json.message_id, rating: 1 });
        expect([fb.status, errorCode(fb)]).toEqual([503, "database_unavailable"]);
        expect(performance.now() - started).toBeLessThan(45_000);
        expect((await fetch(base + "/api/health")).status).toBe(200);
        expect((await fetch(base + "/api/ready")).status).toBe(503);
      });
      // Every frozen connection was discarded, so the pool can serve again.
      const after = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(`Après le gel ${i}`)));
      expect(after.map((r) => r.status)).toEqual(Array(12).fill(200));
      expect((await ask("#stub:history", s)).json.answer).toBe("[STUB] history=2 lang=none");
    }, 150_000);

    it("reports an unavailable AI service (no silent fallback) and recovers", async () => {
      const s = `e2e-${randomUUID()}`;
      const a = await ask("Question avant panne", s);
      expect(a.status).toBe(200);
      expect(validate.officialChatResponse(a.json).ok).toBe(true);
      await withStopped("agents-stub", async () => {
        // First call: a stopped container may hang (504 ai_timeout) or refuse (503).
        const first = await ask("Question pendant la panne", s);
        expect([[503, "ai_unavailable"], [504, "ai_timeout"]]).toContainEqual([first.status, errorCode(first)]);
        expect(first.json.answer).toBeUndefined();
        // Next call re-checks /health first and fails fast as unavailable.
        const r = await ask("Deuxième question pendant la panne", s);
        expect([r.status, errorCode(r)]).toEqual([503, "ai_unavailable"]);
        const ready = await fetch(`${base}/api/ready`);
        expect(ready.status).toBe(503);
        expect(await ready.json()).toMatchObject({ status: "not_ready", checks: { database: "ok", ai_service: "fail" } });
        const fb = await post("/feedback", { session_id: s, user: { employee_id: EMP, role: "employee" }, message_id: a.json.message_id, rating: -1 });
        expect([fb.status, fb.json.learning_status]).toEqual([202, "not_processed"]);
      });
      const back = await ask("Question après la panne", s);
      expect(back.status).toBe(200);
    }, 90_000);

    it("restores readiness even when the outage check throws", async () => {
      const failure = new Error("simulated assertion failure");
      await expect(withStopped("agents-stub", async () => { throw failure; })).rejects.toBe(failure);
      expect((await ask("Après reprise du service")).status).toBe(200);
    }, 90_000);
  });
});
