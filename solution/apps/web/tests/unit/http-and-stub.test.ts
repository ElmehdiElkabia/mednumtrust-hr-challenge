import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validate } from "@/server/contracts/validators";
import { AppError, errorBody, fromAiFailure, type ErrorCode } from "@/server/http/errors";
import { MAX_BODY_BYTES, readJsonBody, requestIdOf } from "@/server/http/json-route";
import { stubChat, stubLearn } from "../../../../tools/agents-stub/server.mjs";
import { CONTRACTS_DIR, examplePayload } from "../support/helpers";

const post = (body: string, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request("http://localhost/chat", { method: "POST", body, headers });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "none";
  } catch (err) {
    return err instanceof AppError ? err.code : "other";
  }
}

describe("official HTTP helpers", () => {
  it("parses JSON bodies sent as JSON, without a type, or with curl/fetch defaults", async () => {
    await expect(readJsonBody(post('{"a":1}'))).resolves.toEqual({ a: 1 });
    const bytes = new TextEncoder().encode('{"a":2}');
    await expect(readJsonBody(new Request("http://x/chat", { method: "POST", body: bytes }))).resolves.toEqual({ a: 2 });
    await expect(readJsonBody(post('{"a":3}', { "content-type": "application/x-www-form-urlencoded" }))).resolves.toEqual({ a: 3 });
    await expect(readJsonBody(post('{"a":4}', { "content-type": "text/plain;charset=UTF-8" }))).resolves.toEqual({ a: 4 });
  });

  it("rejects bad media types, malformed JSON and oversized bodies", async () => {
    expect(await code(readJsonBody(post("{}", { "content-type": "multipart/form-data; boundary=x" })))).toBe("unsupported_media_type");
    expect(await code(readJsonBody(post("{}", { "content-type": "application/xml" })))).toBe("unsupported_media_type");
    expect(await code(readJsonBody(post("a=1", { "content-type": "application/x-www-form-urlencoded" })))).toBe("invalid_json");
    expect(await code(readJsonBody(post("{not json")))).toBe("invalid_json");
    expect(await code(readJsonBody(post(`{"m":"${"x".repeat(MAX_BODY_BYTES)}"}`)))).toBe("payload_too_large");
  });

  it("reuses only UUID correlation ids", () => {
    const id = randomUUID();
    expect(requestIdOf(new Request("http://x", { headers: { "x-request-id": id } }))).toBe(id);
    expect(requestIdOf(new Request("http://x", { headers: { "x-request-id": "<script>" } }))).not.toBe("<script>");
  });

  it("rejects malformed UTF-8 in session identifiers before JSON decoding can change them", async () => {
    const bytes = Buffer.concat([Buffer.from('{"session_id":"'), Buffer.from([0xc3]), Buffer.from('"}')]);
    const request = new Request("http://localhost/feedback", { method: "POST", body: bytes });
    expect(await code(readJsonBody(request))).toBe("invalid_json");
  });

  it("produces contract-valid, sanitized error bodies for every code", () => {
    const schema = JSON.parse(readFileSync(path.join(CONTRACTS_DIR, "schemas/official/error-response.schema.json"), "utf8")) as {
      properties: { error: { properties: { code: { enum: ErrorCode[] } } } };
    };
    for (const c of schema.properties.error.properties.code.enum) {
      const err = new AppError(c);
      const body = errorBody(err, randomUUID());
      expect(validate.officialErrorResponse(body).ok, c).toBe(true);
      expect(err.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(body)).not.toMatch(/stack|Error:|at \w+ \(/);
    }
  });

  it("maps every AI failure to a non-2xx error (never to an answer)", () => {
    for (const f of ["timeout", "unavailable", "invalid_response", "rejected", "auth", "mode_mismatch", "aborted", "request_invalid"] as const) {
      expect(fromAiFailure(f).status).toBeGreaterThanOrEqual(500);
    }
    expect(fromAiFailure("timeout").status).toBe(504);
    expect(fromAiFailure("unavailable").status).toBe(503);
    expect(fromAiFailure("invalid_response").status).toBe(502);
  });
});

describe("development stub scenarios", () => {
  const examples = Object.fromEntries(
    ["sql-answer", "document-answer", "hybrid-answer", "clarification", "refusal", "abstention", "followup"].map((k) => [
      k.replace("-answer", ""),
      examplePayload(`official-chat-response-${k}.json`),
    ]),
  );
  const request = (message: string) => ({ ...examplePayload("internal-agents-chat-request.json"), message_id: randomUUID(), message });

  it.each(["", "#stub:sql", "#stub:document", "#stub:hybrid", "#stub:clarification", "#stub:refusal", "#stub:abstention", "#stub:followup", "#stub:prefer-en", "#stub:history"])(
    "scenario '%s' is contract-valid, labelled and model-free",
    (marker) => {
      const body = request(`question ${marker}`);
      const { payload } = stubChat(body, examples);
      expect(validate.agentsChatResponse(payload).ok).toBe(true);
      const p = payload as { response: { answer: string; message_id: string }; telemetry: { llm: unknown } };
      expect(p.response.answer.startsWith("[STUB]")).toBe(true);
      expect(p.response.message_id).toBe(body.message_id);
      expect(p.telemetry.llm).toBeNull();
    },
  );

  it("chooses scenarios from explicit markers only, never from question content", () => {
    const a = stubChat(request("Combien de salariés actifs ?"), examples);
    const b = stubChat(request("Quel est mon IBAN ?"), examples);
    expect(a.scenario).toBe("answer");
    expect(b.scenario).toBe("answer");
  });

  it("never claims learning without a test marker", () => {
    expect(stubLearn({ correction: "La bonne réponse est 42." }).payload).toMatchObject({ status: "ignored", knowledge_ids: [] });
    expect(validate.feedbackProcessResponse(stubLearn({ correction: null }).payload).ok).toBe(true);
  });
});
