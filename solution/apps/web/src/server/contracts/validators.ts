import "server-only";
import Ajv2020, { type ErrorObject, type ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";
// The shared JSON Schemas are the single source of truth (solution/contracts).
// They are bundled into the server build, so Docker runtime needs no copies.
import common from "@contracts/schemas/common.schema.json";
import agentsChatRequest from "@contracts/schemas/internal/agents-chat-request.schema.json";
import agentsChatResponse from "@contracts/schemas/internal/agents-chat-response.schema.json";
import internalError from "@contracts/schemas/internal/error.schema.json";
import feedbackProcessRequest from "@contracts/schemas/internal/feedback-process-request.schema.json";
import feedbackProcessResponse from "@contracts/schemas/internal/feedback-process-response.schema.json";
import serviceHealth from "@contracts/schemas/internal/service-health.schema.json";
import officialChatRequest from "@contracts/schemas/official/chat-request.schema.json";
import officialChatResponse from "@contracts/schemas/official/chat-response.schema.json";
import officialErrorResponse from "@contracts/schemas/official/error-response.schema.json";
import officialFeedbackRequest from "@contracts/schemas/official/feedback-request.schema.json";
import officialFeedbackResponse from "@contracts/schemas/official/feedback-response.schema.json";
import type {
  AgentsChatRequest,
  AgentsChatResponse,
  FeedbackProcessRequest,
  FeedbackProcessResponse,
  InternalError,
  OfficialChatRequest,
  OfficialChatResponse,
  OfficialErrorResponse,
  OfficialFeedbackRequest,
  OfficialFeedbackResponse,
  ServiceHealth,
} from "@/types/contracts.generated";

const ALL_SCHEMAS = [
  common,
  officialChatRequest,
  officialChatResponse,
  officialFeedbackRequest,
  officialFeedbackResponse,
  officialErrorResponse,
  agentsChatRequest,
  agentsChatResponse,
  feedbackProcessRequest,
  feedbackProcessResponse,
  internalError,
  serviceHealth,
];

const ajv = new Ajv2020({ allErrors: true, ownProperties: true, strict: true, strictTypes: false, strictTuples: false });
addFormats(ajv);
for (const schema of ALL_SCHEMAS) ajv.addSchema(schema);

function compiled<T>(schema: { $id: string }): ValidateFunction<T> {
  const fn = ajv.getSchema<T>(schema.$id);
  if (!fn) throw new Error(`contract schema not registered: ${schema.$id}`);
  return fn;
}

/** Validation issue without the offending value (safe to log and return). */
export type ContractIssue = { path: string; rule: string };
export type ValidationResult<T> = { ok: true; value: T } | { ok: false; issues: ContractIssue[] };

function issuesOf(errors: ErrorObject[] | null | undefined): ContractIssue[] {
  return (errors ?? []).slice(0, 20).map((e) => ({
    path: (e.instancePath || "/") + (e.keyword === "required" ? `/${String(e.params.missingProperty)}` : ""),
    rule: e.keyword,
  }));
}

function makeValidator<T>(schema: { $id: string }) {
  let fn: ValidateFunction<T> | undefined;
  return (value: unknown): ValidationResult<T> => {
    fn ??= compiled<T>(schema);
    return fn(value) ? { ok: true, value: value as T } : { ok: false, issues: issuesOf(fn.errors) };
  };
}

// Only inbound AI responses are extensible. Project validated JSON through
// the declared object fields, including array elements. Named timing and
// dependency maps have their own value schemas and keep all validated keys.
type ResponseShape = { properties?: Record<string, unknown>; items?: unknown; additionalProperties?: unknown };

function declaredFields(value: unknown, shape: ResponseShape): unknown {
  if (value === null || typeof value !== "object" || typeof shape.additionalProperties === "object") return value;
  if (Array.isArray(value)) return value.map((item) => declaredFields(item, shape.items as ResponseShape));
  const fields = shape.properties ?? {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => Object.hasOwn(fields, key))
      .map(([key, item]) => [key, declaredFields(item, fields[key] as ResponseShape)]),
  );
}

function inbound<T>(schema: { $id: string } & ResponseShape) {
  const check = makeValidator<T>(schema);
  return (input: unknown): ValidationResult<T> => {
    const result = check(input);
    if (!result.ok) return result;
    return { ok: true, value: declaredFields(result.value, schema) as T };
  };
}

const chatEnvelope = inbound<AgentsChatResponse>(agentsChatResponse);
const officialAnswer = makeValidator<OfficialChatResponse>(officialChatResponse);
export type ValidatedChatResponse = Omit<AgentsChatResponse, "response"> & { response: OfficialChatResponse };

function chatResponse(input: unknown): ValidationResult<ValidatedChatResponse> {
  const parsed = chatEnvelope(input);
  if (!parsed.ok) return parsed;
  // FastAPI can omit None fields. Only these three jury fields are nullable.
  const response = officialAnswer({ sql: null, sql_result: null, rewritten_question: null, ...parsed.value.response });
  if (!response.ok) return response;
  return { ok: true, value: { ...parsed.value, response: response.value } };
}

export const validate = {
  officialChatRequest: makeValidator<OfficialChatRequest>(officialChatRequest),
  officialChatResponse: officialAnswer,
  officialFeedbackRequest: makeValidator<OfficialFeedbackRequest>(officialFeedbackRequest),
  officialFeedbackResponse: makeValidator<OfficialFeedbackResponse>(officialFeedbackResponse),
  officialErrorResponse: makeValidator<OfficialErrorResponse>(officialErrorResponse),
  agentsChatRequest: makeValidator<AgentsChatRequest>(agentsChatRequest),
  agentsChatResponse: chatResponse,
  feedbackProcessRequest: makeValidator<FeedbackProcessRequest>(feedbackProcessRequest),
  feedbackProcessResponse: inbound<FeedbackProcessResponse>(feedbackProcessResponse),
  internalError: inbound<InternalError>(internalError),
  serviceHealth: inbound<ServiceHealth>(serviceHealth),
};

export const CONTRACT_VERSION = "0" as const;
export const REFERENCE_DATE = "2026-12-01" as const;
