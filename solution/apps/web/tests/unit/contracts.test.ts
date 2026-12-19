import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentsChatResponse } from "@/types/contracts.generated";
import { validate } from "@/server/contracts/validators";
import { CONTRACTS_DIR, examplePayload, loadExample } from "../support/helpers";

const BY_SCHEMA: Record<string, (v: unknown) => { ok: boolean }> = {
  "official/chat-request.schema.json": validate.officialChatRequest,
  "official/chat-response.schema.json": validate.officialChatResponse,
  "official/feedback-request.schema.json": validate.officialFeedbackRequest,
  "official/feedback-response.schema.json": validate.officialFeedbackResponse,
  "official/error-response.schema.json": validate.officialErrorResponse,
  "internal/agents-chat-request.schema.json": validate.agentsChatRequest,
  "internal/agents-chat-response.schema.json": validate.agentsChatResponse,
  "internal/feedback-process-request.schema.json": validate.feedbackProcessRequest,
  "internal/feedback-process-response.schema.json": validate.feedbackProcessResponse,
  "internal/error.schema.json": validate.internalError,
  "internal/service-health.schema.json": validate.serviceHealth,
};

describe("shared contracts (TypeScript side)", () => {
  const files = readdirSync(path.join(CONTRACTS_DIR, "examples")).filter((f) => f.endsWith(".json"));

  it("has a validator for every example's schema", () => {
    expect(files.length).toBeGreaterThanOrEqual(22);
    for (const f of files) expect(BY_SCHEMA[loadExample(f).schema], f).toBeTypeOf("function");
  });

  it.each(files)("Ajv agrees with the example declaration: %s", (file) => {
    const ex = loadExample(file);
    expect(BY_SCHEMA[ex.schema]!(ex.payload).ok).toBe(ex.valid);
  });

  it("validation issues carry paths and rules, never submitted values", () => {
    const r = validate.officialChatRequest({ session_id: "s", user: { employee_id: "SECRET-VALUE", role: "employee" }, message: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.length).toBeGreaterThan(0);
      expect(JSON.stringify(r.issues)).not.toContain("SECRET-VALUE");
    }
  });

  it("generated TypeScript types are in sync with the JSON Schemas", () => {
    const out = execFileSync(process.execPath, ["scripts/generate-contract-types.mjs", "--check"], { cwd: path.resolve(import.meta.dirname, "../..") });
    expect(out.toString()).toMatch(/up to date/i);
  });
});

describe("AI response normalization", () => {
  it("keeps only declared fields at every level, including SQL, citations and telemetry", () => {
    const expected = examplePayload<AgentsChatResponse>("internal-agents-chat-response.json");
    expected.response.sql = "SELECT 1";
    expected.response.sql_result = { columns: ["n"], rows: [[1]] };
    expected.memory_updates.preferences = { answer_language: null };
    const wire = structuredClone(expected);
    for (const object of [
      wire, wire.response, wire.response.sources[0], wire.response.retrieved[0], wire.response.sql_result,
      wire.telemetry, wire.telemetry.guardrails![0], wire.telemetry.llm, wire.telemetry.retrieval,
      wire.memory_updates, wire.memory_updates.preferences,
    ]) {
      Object.assign(object!, { extra: { debug: "PRIVATE" }, constructor: "ignored" });
    }
    const result = validate.agentsChatResponse(wire);
    expect(result).toEqual({ ok: true, value: expected });
    expect(validate.officialChatResponse(wire.response).ok).toBe(false);
    expect(JSON.stringify(wire)).toContain("PRIVATE");
  });

  it("restores omitted nullable fields and validates the exact public shape", () => {
    const wire = examplePayload<AgentsChatResponse>("internal-agents-chat-response.json");
    delete wire.response.sql;
    delete wire.response.sql_result;
    delete wire.response.rewritten_question;
    const parsed = validate.agentsChatResponse(wire);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.response).toEqual({ ...wire.response, sql: null, sql_result: null, rewritten_question: null });
    expect(validate.officialChatResponse(parsed.value.response).ok).toBe(true);
    expect(validate.officialChatResponse(wire.response).ok).toBe(false);
  });

  it.each([
    { answer: undefined }, { sql: false }, { refused: "false" }, { error: "failed" },
    { sql: undefined, sql_result: { columns: [], rows: [] } },
    { sources: [{ source_id: "x", snippet: 42 }] }, { retrieved: [{ score: 1 }] },
  ])("rejects malformed known fields %j", (bad) => {
    const chat = examplePayload<AgentsChatResponse>("internal-agents-chat-response.json");
    expect(validate.agentsChatResponse({ ...chat, response: { ...chat.response, ...bad } }).ok).toBe(false);
  });

  it("drops extensions from health, feedback and errors and keeps typed dependency checks", () => {
    const health = examplePayload("internal-service-health-real.json");
    const feedback = { contract_version: "0", status: "ignored", knowledge_ids: [] };
    const error = examplePayload<{ error: object }>("internal-error-service-unavailable.json");
    expect(validate.serviceHealth({ ...health, build: "x" })).toEqual({ ok: true, value: health });
    expect(validate.feedbackProcessResponse({ ...feedback, debug: "x" })).toEqual({ ok: true, value: feedback });
    expect(validate.internalError({ ...error, error: { ...error.error, trace: "x" } })).toEqual({ ok: true, value: error });
    expect(validate.feedbackProcessResponse({ ...feedback, reason: 5 }).ok).toBe(false);
  });
});
