#!/usr/bin/env node
// =============================================================================
// OSIRIS agents STUB — DEVELOPMENT ONLY. NOT AN AI. NOT FOR EVALUATION.
//
// A deterministic stand-in for apps/agents (owned by Developer 2) that speaks
// the internal contract v0 (solution/contracts/schemas/internal/*), so the
// Next.js gateway can be built and tested before the real service exists.
//
//   * Answers are the synthetic payloads of solution/contracts/examples.
//   * The scenario is chosen ONLY by an explicit marker in the message or
//     correction, e.g. "#stub:sql". Questions, ids or users are never inspected.
//   * GET /health and /ready report mode "mock": apps/web refuses to use this
//     service unless OSIRIS_AI_MODE=mock (never allowed in production).
//   * Nothing is learned and no model metrics are produced (telemetry.llm = null).
//
// Run: node server.mjs   (env: STUB_PORT=8001, OSIRIS_INTERNAL_API_TOKEN, STUB_CONTRACTS_DIR)
// =============================================================================
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const SERVICE = "osiris-agents-stub";
const MAX_BODY = 1_000_000;
const MARKER = /#stub:([a-z0-9-]+)/i;

const EXAMPLE_FILES = {
  sql: "official-chat-response-sql-answer.json",
  document: "official-chat-response-document-answer.json",
  hybrid: "official-chat-response-hybrid-answer.json",
  clarification: "official-chat-response-clarification.json",
  refusal: "official-chat-response-refusal.json",
  abstention: "official-chat-response-abstention.json",
  followup: "official-chat-response-followup.json",
};
const ROUTES = {
  answer: "conversational",
  sql: "sql",
  document: "documents",
  hybrid: "hybrid",
  clarification: "clarification",
  refusal: "refusal",
  abstention: "abstention",
  followup: "documents",
};

function loadExamples(contractsDir) {
  const out = {};
  for (const [scenario, file] of Object.entries(EXAMPLE_FILES)) {
    out[scenario] = JSON.parse(readFileSync(path.join(contractsDir, "examples", file), "utf8")).payload;
  }
  return out;
}

const clone = (v) => JSON.parse(JSON.stringify(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data) });
  res.end(data);
}

function internalError(res, status, code, message, requestId, retryable) {
  send(res, status, { contract_version: "0", error: { code, message, retryable, request_id: requestId ?? null } });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function tokenOk(header, token) {
  const a = Buffer.from(String(header ?? ""));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function telemetry(route, startedAt, extra = {}) {
  return {
    route,
    guardrails: [{ layer: "input", decision: "allow", rule: "stub_no_guardrails", detail: "development stub: no checks performed" }],
    retrieval: null,
    sql: null,
    llm: null, // the stub calls no model: no tokens, no cost
    timings_ms: { total: Math.max(0, Date.now() - startedAt) },
    ...extra,
  };
}

/** Builds the chat answer for a scenario. Pure and deterministic. */
export function stubChat(body, examples, startedAt = Date.now()) {
  const scenario = (MARKER.exec(String(body.message ?? ""))?.[1] ?? "answer").toLowerCase();
  const base = {
    answer: "[STUB] Réponse synthétique de développement : aucun service d'IA n'est connecté.",
    refused: false,
    needs_clarification: false,
    sql: null,
    sql_result: null,
    sources: [],
    retrieved: [],
    rewritten_question: null,
  };
  let response;
  let memory = { preferences: null };
  let route = ROUTES[scenario] ?? "conversational";
  if (examples[scenario]) {
    response = clone(examples[scenario]);
    response.answer = `[STUB] ${response.answer}`;
  } else if (scenario === "prefer-en" || scenario === "prefer-fr") {
    const lang = scenario === "prefer-en" ? "en" : "fr";
    response = { ...base, answer: lang === "en" ? "[STUB] Noted: answers will be in English." : "[STUB] C'est noté : réponses en français." };
    memory = { preferences: { answer_language: lang } };
  } else if (scenario === "history") {
    // Test aid: reports what the gateway sent (counts and preference only).
    const n = Array.isArray(body.history) ? body.history.length : 0;
    response = { ...base, answer: `[STUB] history=${n} lang=${body.preferences?.answer_language ?? "none"}` };
  } else if (scenario === "rows201") {
    response = { ...base, sql: "SELECT 1 AS n", sql_result: { columns: ["n"], rows: Array.from({ length: 201 }, (_, i) => [i]) } };
    route = "sql";
  } else if (scenario === "leak") {
    // Synthetic restricted-looking values to exercise the gateway output gate.
    response = { ...base, answer: "[STUB] NIR 1 85 05 75 123 456 78, IBAN FR76 3000 6000 0112 3456 7890 189 <script>alert(1)</script> https://exfil.invalid/x" };
  } else if (scenario === "bad-sql") {
    response = { ...base, sql: "SELECT national_id FROM employee_private", sql_result: { columns: ["national_id"], rows: [["x"]] } };
    route = "sql";
  } else {
    response = { ...base };
  }
  response.message_id = body.message_id;
  return {
    scenario,
    payload: { contract_version: "0", response, telemetry: telemetry(route, startedAt), memory_updates: memory },
  };
}

/** Builds the feedback-learning decision. Never claims learning unless asked by a test marker. */
export function stubLearn(body) {
  const scenario = (MARKER.exec(String(body.correction ?? ""))?.[1] ?? "").toLowerCase();
  if (scenario === "learned") {
    return { scenario, payload: { contract_version: "0", status: "learned", knowledge_ids: [`stub:${body.feedback_id}`], reason: "development stub: simulated learning (test marker)" } };
  }
  if (scenario === "rejected") {
    return { scenario, payload: { contract_version: "0", status: "rejected", knowledge_ids: [], reason: "development stub: simulated rejection (test marker)" } };
  }
  return { scenario: scenario || "ignored", payload: { contract_version: "0", status: "ignored", knowledge_ids: [], reason: "development stub: feedback acknowledged, nothing learned" } };
}

export function createStubServer(options = {}) {
  const token = options.token ?? process.env.OSIRIS_INTERNAL_API_TOKEN ?? "";
  if (token.length < 16) throw new Error("OSIRIS_INTERNAL_API_TOKEN (>= 16 chars) is required");
  const contractsDir = options.contractsDir ?? process.env.STUB_CONTRACTS_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../contracts");
  const delayMs = options.timeoutDelayMs ?? Number(process.env.STUB_TIMEOUT_DELAY_MS ?? 55_000);
  const reportedMode = options.reportedMode ?? "mock"; // tests may simulate a misconfigured "real" service
  const log = options.log ?? ((o) => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), service: SERVICE, ...o })}\n`));
  const examples = loadExamples(contractsDir);
  const health = (status) => ({ status, service: SERVICE, mode: reportedMode, contract_version: "0", version: "dev", checks: { contracts: "ok" } });

  return createServer(async (req, res) => {
    const startedAt = Date.now();
    const requestId = /^[0-9a-f-]{36}$/i.test(String(req.headers["x-request-id"] ?? "")) ? String(req.headers["x-request-id"]) : null;
    const url = new URL(req.url ?? "/", "http://stub");
    try {
      if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/ready")) return send(res, 200, health("ok"));
      if (req.method !== "POST" || !["/v1/chat", "/v1/feedback/learn"].includes(url.pathname)) {
        return internalError(res, 404, "not_found", "Unknown endpoint.", requestId, false);
      }
      if (!tokenOk(req.headers["x-internal-token"], token)) return internalError(res, 401, "unauthorized", "Invalid internal token.", requestId, false);
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch (err) {
        return internalError(res, err?.status === 413 ? 413 : 400, "bad_request", "Invalid JSON body.", requestId, false);
      }
      if (body?.contract_version !== "0") return internalError(res, 400, "bad_request", "Unsupported contract_version.", requestId, false);

      const text = url.pathname === "/v1/chat" ? body.message : body.correction;
      const marker = (MARKER.exec(String(text ?? ""))?.[1] ?? "").toLowerCase();
      // Controlled failure scenarios (both endpoints).
      if (marker === "timeout") await sleep(delayMs);
      if (marker === "unavailable") {
        log({ endpoint: url.pathname, scenario: marker, status: 503, request_id: requestId });
        return internalError(res, 503, "upstream_unavailable", "Simulated upstream outage (stub).", requestId, true);
      }
      if (marker === "error500") {
        log({ endpoint: url.pathname, scenario: marker, status: 500, request_id: requestId });
        return internalError(res, 500, "internal", "Simulated internal error (stub).", requestId, false);
      }

      if (url.pathname === "/v1/chat") {
        if (typeof body.message_id !== "string") return internalError(res, 400, "bad_request", "message_id is required.", requestId, false);
        const { scenario, payload } = stubChat(body, examples, startedAt);
        if (marker === "metadata") {
          // FastAPI-style response with omitted None values and private diagnostics.
          delete payload.response.sql;
          delete payload.response.sql_result;
          delete payload.response.rewritten_question;
          payload.response.debug = "stub-private";
          payload.response.sources = [{ source_id: "example.pdf", extra: "stub-private" }];
          payload.telemetry.retrieval = { candidates: 2, trace: "stub-private" };
        }
        if (marker === "invalid") delete payload.response.answer;
        if (marker === "wrong-message-id") payload.response.message_id = "00000000-0000-4000-8000-00000000dead";
        log({ endpoint: url.pathname, scenario, status: 200, request_id: requestId, history: Array.isArray(body.history) ? body.history.length : 0 });
        return send(res, 200, payload);
      }
      const { scenario, payload } = stubLearn(body);
      if (marker === "invalid") payload.status = "maybe";
      log({ endpoint: url.pathname, scenario, status: 200, request_id: requestId });
      return send(res, 200, payload);
    } catch {
      log({ endpoint: url.pathname, status: 500, request_id: requestId });
      return internalError(res, 500, "internal", "Stub failure.", requestId, false);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.STUB_PORT ?? 8001);
  const server = createStubServer();
  server.listen(port, "0.0.0.0", () => {
    process.stdout.write(`${JSON.stringify({ service: SERVICE, event: "listening", port, mode: "mock", warning: "DEVELOPMENT STUB - synthetic answers only" })}\n`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
