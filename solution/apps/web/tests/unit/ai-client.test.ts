import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AgentsChatRequest, FeedbackProcessRequest } from "@/types/contracts.generated";
import { AiServiceError, HttpAiService, MAX_RESPONSE_BYTES } from "@/server/ai/client";
import { createStubServer } from "../../../../tools/agents-stub/server.mjs";
import { aiConfig, close, CONTRACTS_DIR, examplePayload, listen, memoryLogger, TEST_TOKEN } from "../support/helpers";

function chatRequest(message: string): AgentsChatRequest {
  const req = examplePayload<AgentsChatRequest>("internal-agents-chat-request.json");
  return { ...req, request_id: randomUUID(), message_id: randomUUID(), message };
}
function learnRequest(correction: string | null): FeedbackProcessRequest {
  return { ...examplePayload<FeedbackProcessRequest>("internal-feedback-process-request.json"), request_id: randomUUID(), correction };
}
async function failure(p: Promise<unknown>): Promise<AiServiceError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AiServiceError) return err;
    throw err;
  }
  throw new Error("expected an AiServiceError");
}
const opts = () => ({ requestId: randomUUID() });

describe("HttpAiService against the development stub", () => {
  let stub: Server;
  let url: string;
  beforeAll(async () => {
    stub = createStubServer({ token: TEST_TOKEN, contractsDir: CONTRACTS_DIR, timeoutDelayMs: 1_500, log: () => {} });
    url = await listen(stub);
  });
  afterAll(() => close(stub));

  it("returns a validated answer that echoes the gateway message_id", async () => {
    const ai = new HttpAiService(aiConfig(url), memoryLogger().logger);
    const req = chatRequest("Combien de salariés ? #stub:sql");
    const { body, latencyMs } = await ai.chat(req, opts());
    expect(body.response.message_id).toBe(req.message_id);
    expect(body.response.sql).toMatch(/^SELECT/);
    expect(body.telemetry.llm).toBeNull();
    expect(latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("maps a slow service to timeout", async () => {
    const ai = new HttpAiService(aiConfig(url, { chatTimeoutMs: 300 }), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest("x #stub:timeout"), opts()))).failure).toBe("timeout");
  });

  it.each([
    ["#stub:invalid", "invalid_response"],
    ["#stub:wrong-message-id", "invalid_response"],
    ["#stub:rows201", "invalid_response"],
    ["#stub:unavailable", "unavailable"],
    ["#stub:error500", "unavailable"],
  ])("maps %s to %s (never to an answer)", async (marker, expected) => {
    const ai = new HttpAiService(aiConfig(url), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest(`x ${marker}`), opts()))).failure).toBe(expected);
  });

  it("maps a wrong internal token to auth", async () => {
    const ai = new HttpAiService(aiConfig(url, { token: "wrong-token-0123456789abcdef" }), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("auth");
  });

  it("refuses a service whose mode differs from the configured mode", async () => {
    const { logger, lines } = memoryLogger();
    const ai = new HttpAiService(aiConfig(url, { mode: "real" }), logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("mode_mismatch");
    expect(lines.some((l) => l.event === "ai.mode_mismatch")).toBe(true);
  });

  it("validates the request before sending it", async () => {
    const ai = new HttpAiService(aiConfig(url), memoryLogger().logger);
    const bad = { ...chatRequest("x"), user: { employee_id: 1, role: "admin" } } as unknown as AgentsChatRequest;
    expect((await failure(ai.chat(bad, opts()))).failure).toBe("request_invalid");
  });

  it("reports the caller going away as aborted", async () => {
    const ai = new HttpAiService(aiConfig(url, { chatTimeoutMs: 5_000 }), memoryLogger().logger);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    expect((await failure(ai.chat(chatRequest("x #stub:timeout"), { requestId: randomUUID(), signal: controller.signal }))).failure).toBe("aborted");
  });

  it("returns honest learning decisions", async () => {
    const ai = new HttpAiService(aiConfig(url), memoryLogger().logger);
    expect((await ai.learnFromFeedback(learnRequest("une correction"), opts())).body.status).toBe("ignored");
    expect((await ai.learnFromFeedback(learnRequest("ok #stub:learned"), opts())).body.status).toBe("learned");
  });

  it("reads health and readiness with the reported mode", async () => {
    const ai = new HttpAiService(aiConfig(url), memoryLogger().logger);
    await expect(ai.health("ready", opts())).resolves.toMatchObject({ status: "ok", mode: "mock", contract_version: "0" });
  });
});

describe("HttpAiService retry and size rules", () => {
  let server: Server | undefined;
  afterEach(async () => {
    if (server) await close(server);
    server = undefined;
  });

  function counting(handler: (path: string) => { status: number; body: string }) {
    const hits: string[] = [];
    server = createServer((req, res) => {
      hits.push(`${req.method} ${req.url}`);
      req.resume();
      req.on("end", () => {
        const out = handler(req.url ?? "");
        res.writeHead(out.status, { "content-type": "application/json" });
        res.end(out.body);
      });
    });
    return { hits, server };
  }
  const healthy = JSON.stringify({ status: "ok", service: "fake", mode: "mock", contract_version: "0" });

  const probe = (fields: object, status = 200) => ({ status, body: JSON.stringify({ ...JSON.parse(healthy), ...fields }) });

  it.each([
    { status: "ok", build_info: { hash: "v1" } },
    { status: "degraded", ready: true, checks: { optional: "fail" } },
  ])("allows operational chat with %j", async (health) => {
    const req = chatRequest("Bonjour");
    const envelope = examplePayload("internal-agents-chat-response.json");
    const { hits, server: s } = counting((path) => path === "/health" ? probe(health) : {
      status: 200,
      body: JSON.stringify({ ...envelope, response: { ...envelope.response as object, message_id: req.message_id } }),
    });
    const ai = new HttpAiService(aiConfig(await listen(s)), memoryLogger().logger);
    expect((await ai.chat(req, opts())).body.response.message_id).toBe(req.message_id);
    expect(hits).toEqual(["GET /health", "POST /v1/chat"]);
  });

  it.each([
    [{ status: "degraded", ready: false }, "unavailable"],
    [{ status: "unavailable", ready: true }, "unavailable"],
    [{ status: "ok", ready: false }, "unavailable"],
    [{ status: "degraded", ready: "true" }, "invalid_response"],
    [{ mode: undefined }, "invalid_response"],
    [{ status: "degraded", ready: true, mode: "real" }, "mode_mismatch"],
  ] as const)("blocks chat before POST for %j", async (health, category) => {
    const { hits, server: s } = counting(() => probe(health));
    const ai = new HttpAiService(aiConfig(await listen(s)), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe(category);
    expect(hits).toEqual(["GET /health"]);
  });

  it.each([
    [probe({ status: "ok" }), null],
    [probe({ status: "degraded", ready: true }), null],
    [probe({ status: "degraded" }), "unavailable"],
    [probe({ status: "degraded", ready: true }, 503), "unavailable"],
    [probe({ status: "ok", mode: "real" }), "mode_mismatch"],
  ] as const)("checks /ready when degraded liveness gives no decision (%j)", async (ready, category) => {
    const { hits, server: s } = counting((path) => {
      if (path === "/health") return probe({ status: "degraded" });
      if (path === "/ready") return ready;
      return { status: 200, body: JSON.stringify({ contract_version: "0", status: "ignored", knowledge_ids: [], trace: "x" }) };
    });
    const ai = new HttpAiService(aiConfig(await listen(s)), memoryLogger().logger);
    const result = ai.learnFromFeedback(learnRequest("c"), opts());
    if (category) {
      expect((await failure(result)).failure).toBe(category);
      expect(hits).toEqual(["GET /health", "GET /ready"]);
    } else {
      expect((await result).body).toEqual({ contract_version: "0", status: "ignored", knowledge_ids: [] });
      expect(hits).toEqual(["GET /health", "GET /ready", "POST /v1/feedback/learn"]);
    }
  });

  it("never retries feedback learning (it may have side effects)", async () => {
    const { hits, server: s } = counting((p) => (p === "/health" ? { status: 200, body: healthy } : { status: 503, body: "{}" }));
    const ai = new HttpAiService(aiConfig(await listen(s)), memoryLogger().logger);
    expect((await failure(ai.learnFromFeedback(learnRequest("c"), opts()))).failure).toBe("unavailable");
    expect(hits.filter((h) => h.startsWith("POST"))).toHaveLength(1);
  });

  it("does not retry a delivered chat request that failed", async () => {
    const { hits, server: s } = counting((p) => (p === "/health" ? { status: 200, body: healthy } : { status: 500, body: "{}" }));
    const ai = new HttpAiService(aiConfig(await listen(s)), memoryLogger().logger);
    await failure(ai.chat(chatRequest("x"), opts()));
    expect(hits.filter((h) => h.startsWith("POST"))).toHaveLength(1);
  });

  it("rejects oversized responses", async () => {
    const big = JSON.stringify({ pad: "x".repeat(2_100_000) });
    const { server: s } = counting((p) => (p === "/health" ? { status: 200, body: healthy } : { status: 200, body: big }));
    const ai = new HttpAiService(aiConfig(await listen(s)), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("invalid_response");
  });

  it("treats a refused connection as unavailable after bounded health retries", async () => {
    const { hits, server: s } = counting(() => ({ status: 200, body: healthy }));
    const url = await listen(s);
    await close(s);
    server = undefined;
    const { logger } = memoryLogger();
    const ai = new HttpAiService(aiConfig(url), logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("unavailable");
    expect(hits).toHaveLength(0);
  });

  it("re-checks health after an outage and reports a silent service as unavailable", async () => {
    let healthHits = 0;
    let silent = false;
    server = createServer((req, res) => {
      req.resume();
      if (req.url === "/health") {
        healthHits++;
        if (silent) return; // never answers
        res.writeHead(200, { "content-type": "application/json" });
        res.end(healthy);
        return;
      }
      if (silent) return;
      res.writeHead(503).end("{}");
    });
    const ai = new HttpAiService(aiConfig(await listen(server), { chatTimeoutMs: 300, healthTimeoutMs: 200 }), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("unavailable");
    expect(healthHits).toBe(1);
    silent = true;
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("unavailable");
    expect(healthHits).toBe(2);
  });

  it("does not retry health checks that got a real HTTP answer", async () => {
    const { hits, server: s } = counting(() => ({ status: 503, body: JSON.stringify({ status: "unavailable", service: "fake", mode: "mock", contract_version: "0" }) }));
    const ai = new HttpAiService(aiConfig(await listen(s)), memoryLogger().logger);
    expect((await failure(ai.health("ready", opts()))).failure).toBe("unavailable");
    expect(hits).toHaveLength(1);
  });
});

describe("AI request budgets", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function streamedChat(chunks: Uint8Array[], declared?: number, finish = true) {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        if (finish) controller.close();
      },
      cancel,
    });
    const headers = declared == null ? undefined : { "content-length": String(declared) };
    vi.stubGlobal("fetch", vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "ok", mode: "mock", service: "fake", contract_version: "0" }))
      .mockResolvedValueOnce(new Response(stream, { headers })));
    return { cancel, ai: new HttpAiService(aiConfig("http://agents"), memoryLogger().logger) };
  }

  it("decodes split UTF-8 characters up to the exact byte budget", async () => {
    const req = chatRequest("Bonjour");
    const text = "الحساب 🌍 – congés";
    const wire = examplePayload("internal-agents-chat-response.json");
    const bytes = Buffer.from(JSON.stringify({ ...wire, response: { ...wire.response as object, message_id: req.message_id, answer: text } }));
    const split = bytes.indexOf("🌍") + 2;
    const { ai } = streamedChat([bytes.subarray(0, split), bytes.subarray(split), Buffer.alloc(MAX_RESPONSE_BYTES - bytes.length, 32)]);
    expect((await ai.chat(req, opts())).body.response.answer).toBe(text);
  });

  it.each([undefined, 100, MAX_RESPONSE_BYTES + 1])("cancels an open oversized stream with Content-Length %s", async (declared) => {
    // One byte over the limit, well under it when counted in UTF-16 units.
    const { ai, cancel } = streamedChat([Buffer.from("é".repeat(MAX_RESPONSE_BYTES / 2)), Buffer.from("!")], declared, false);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("invalid_response");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects malformed UTF-8 instead of replacing bytes in an answer", async () => {
    const req = chatRequest("x");
    const wire = examplePayload("internal-agents-chat-response.json");
    const json = JSON.stringify({ ...wire, response: { ...wire.response as object, message_id: req.message_id, answer: "INVALID_BYTE" } });
    const [before, after] = json.split("INVALID_BYTE");
    const { ai } = streamedChat([Buffer.from(before!), Buffer.from([0xc3]), Buffer.from(after!)]);
    expect((await failure(ai.chat(req, opts()))).failure).toBe("invalid_response");
  });

  it("shares the same deadline across a preflight and a safe delivery retry", async () => {
    const budget = new AbortController();
    const short = new AbortController();
    const timers = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => ms === 50_000 ? budget.signal : short.signal);
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "ok", mode: "mock", service: "fake", contract_version: "0" }))
      .mockRejectedValueOnce(Object.assign(new Error(), { code: "ECONNREFUSED" }))
      .mockImplementationOnce(async (_url, init) => {
        budget.abort();
        init!.signal!.throwIfAborted();
        return Response.json({});
      });
    vi.stubGlobal("fetch", fetcher);
    const ai = new HttpAiService(aiConfig("http://agents", { chatTimeoutMs: 50_000 }), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("timeout");
    expect(timers.mock.calls).toEqual([[50_000], [1_000]]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[1]![1]!.signal).toBe(fetcher.mock.calls[2]![1]!.signal);
  });

  it("stops before the first probe if the caller already cancelled", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const ai = new HttpAiService(aiConfig("http://agents"), memoryLogger().logger);
    const cancelled = { ...opts(), signal: AbortSignal.abort() };
    expect((await failure(ai.chat(chatRequest("x"), cancelled))).failure).toBe("aborted");
    expect((await failure(ai.learnFromFeedback(learnRequest("c"), cancelled))).failure).toBe("aborted");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("stops a stalled health check when the shorter chat deadline expires", async () => {
    const budget = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => ms === 100 ? budget.signal : new AbortController().signal);
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      budget.abort();
      init!.signal!.throwIfAborted();
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetcher);
    const ai = new HttpAiService(aiConfig("http://agents", { chatTimeoutMs: 100 }), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("timeout");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("cancels a stalled error stream and preserves the HTTP outage category", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({ cancel });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(stream, { status: 503 })));
    const ai = new HttpAiService(aiConfig("http://agents"), memoryLogger().logger);
    expect((await failure(ai.chat(chatRequest("x"), opts()))).failure).toBe("unavailable");
    expect(cancel).toHaveBeenCalledOnce();
  });
});
