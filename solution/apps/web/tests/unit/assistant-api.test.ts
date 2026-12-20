import { describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "@/server/auth/session-cookie";
import type { Identity } from "@/server/auth/identity";
import { createAssistantHandlers } from "@/server/http/assistant-handlers";
import { AppError } from "@/server/http/errors";
import { AuthError, type AuthService, type SafeUser } from "@/server/services/auth-service";
import { sessionChatRequest } from "@/server/services/chat-service";
import { sessionFeedbackRequest } from "@/server/services/feedback-service";
import { memoryLogger } from "../support/helpers";

const USER: SafeUser = {
  persona: "manager", role: "manager", employee_id: 25, first_name: "A", last_name: "B", job_title: "T", department: "D", site: "S",
};
const TOKEN = "a".repeat(43);
const MESSAGE_ID = "6f9619ff-8b86-4d01-b42d-00c04fc964ff";

function setup(opts: { demoMode?: boolean; chatError?: Error } = {}) {
  const auth = {
    currentUser: vi.fn(async (token: string | null) => {
      if (token !== TOKEN) throw new AuthError("unauthenticated");
      return { user: USER, expiresAt: new Date("2026-12-01T16:00:00Z") };
    }),
  } as unknown as AuthService;
  const chat = {
    handle: vi.fn(),
    handleSession: vi.fn(async (identity: Identity, body: unknown) => {
      if (opts.chatError) throw opts.chatError;
      return { identity, body };
    }),
  };
  const feedback = { handle: vi.fn(), handleSession: vi.fn(async () => ({ status: 200 as const, body: { ok: true } })) };
  const { logger } = memoryLogger("debug");
  const h = createAssistantHandlers({
    demoMode: opts.demoMode ?? true,
    auth,
    chat: chat as never,
    feedback: feedback as never,
    logger,
  });
  return { h, chat, feedback };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:8000/api/assistant/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE}=${TOKEN}`, ...headers },
    body: JSON.stringify(body),
  });
}

describe("browser assistant routes", () => {
  it("takes the user from the session, never from the body", async () => {
    const { h, chat } = setup();
    const res = await h.chat(post("chat", { session_id: "s-1", message: "Mes congés ?" }));
    expect(res.status).toBe(200);
    expect(chat.handleSession).toHaveBeenCalledOnce();
    const [identity, body] = chat.handleSession.mock.calls[0]!;
    expect(identity).toEqual({ employeeId: 25, role: "manager", channel: "web", source: "session", roleDowngraded: false });
    expect(body).toEqual({ session_id: "s-1", message: "Mes congés ?" });
    expect(chat.handle).not.toHaveBeenCalled();
  });

  it("refuses unauthenticated, cross-site and non-JSON requests before any service call", async () => {
    const { h, chat, feedback } = setup();
    const noCookie = await h.chat(post("chat", { session_id: "s", message: "m" }, { cookie: "" }));
    expect(noCookie.status).toBe(401);
    expect((await noCookie.json()).error.code).toBe("unauthenticated");
    expect((await h.feedback(post("feedback", {}, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await h.chat(post("chat", {}, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await h.chat(post("chat", {}, { "content-type": "text/plain" }))).status).toBe(415);
    expect(chat.handleSession).not.toHaveBeenCalled();
    expect(feedback.handleSession).not.toHaveBeenCalled();
  });

  it("does not exist when demo sign-in is off", async () => {
    const { h, chat } = setup({ demoMode: false });
    const res = await h.chat(post("chat", { session_id: "s", message: "m" }));
    expect(res.status).toBe(404);
    expect(chat.handleSession).not.toHaveBeenCalled();
  });

  it("reports an unavailable assistant as an error, never as an answer", async () => {
    const { h } = setup({ chatError: new AppError("ai_unavailable") });
    const res = await h.chat(post("chat", { session_id: "s", message: "m" }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: "ai_unavailable", retryable: true });
    expect(body).not.toHaveProperty("answer");
  });

  it("hides unexpected failures behind a generic error", async () => {
    const { h } = setup({ chatError: new Error("connection string postgres://secret") });
    const res = await h.chat(post("chat", { session_id: "s", message: "m" }));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret");
  });
});

describe("browser request bodies", () => {
  it("chat: exactly a session_id and a message", () => {
    expect(sessionChatRequest({ session_id: "s", message: "Bonjour" })).toEqual({ session_id: "s", message: "Bonjour" });
    for (const bad of [
      { session_id: "s", message: "m", user: { employee_id: 1, role: "hr_admin" } },
      { session_id: "s", message: "m", role: "hr_admin" },
      { session_id: "s", message: "m", employee_id: 1 },
      { session_id: "s", message: "   " },
      { session_id: "", message: "m" },
      { message: "m" },
      ["s", "m"],
      null,
    ]) {
      expect(() => sessionChatRequest(bad), JSON.stringify(bad)).toThrow(AppError);
    }
  });

  it("feedback: names an answer by message_id, never a person", () => {
    const ok = { session_id: "s", message_id: MESSAGE_ID, rating: -1, correction: "Le bon chiffre est 25." };
    expect(sessionFeedbackRequest(ok)).toEqual(ok);
    expect(sessionFeedbackRequest({ ...ok, rating: null, correction: null })).toMatchObject({ rating: null, correction: null });
    for (const bad of [
      { ...ok, user: { employee_id: 1, role: "hr_admin" } },
      { ...ok, message_id: "not-a-uuid" },
      { ...ok, rating: 5 },
      { ...ok, correction: 3 },
      { session_id: "s", message_id: MESSAGE_ID, rating: 1 },
    ]) {
      expect(() => sessionFeedbackRequest(bad), JSON.stringify(bad)).toThrow(AppError);
    }
  });
});
