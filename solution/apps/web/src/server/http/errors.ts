import "server-only";
import type { AnswerLanguage, OfficialErrorResponse } from "@/types/contracts.generated";
import type { ContractIssue } from "@/server/contracts/validators";
import type { AiFailure } from "@/server/ai/client";

export type ErrorCode = OfficialErrorResponse["error"]["code"];

const CATALOG: Record<ErrorCode, { status: number; message: string; retryable: boolean }> = {
  invalid_json: { status: 400, message: "The request body is not valid JSON.", retryable: false },
  invalid_request: { status: 400, message: "The request body does not match the API contract.", retryable: false },
  message_too_long: { status: 400, message: "The message is too long.", retryable: false },
  forbidden_identity: { status: 403, message: "This identity is not allowed to use the assistant.", retryable: false },
  not_found: { status: 404, message: "Not found.", retryable: false },
  message_not_found: { status: 404, message: "No answer with this message_id exists in this session for this user.", retryable: false },
  official_api_disabled: { status: 404, message: "Not found.", retryable: false },
  payload_too_large: { status: 413, message: "The request body is too large.", retryable: false },
  unsupported_media_type: { status: 415, message: "Content-Type must be application/json.", retryable: false },
  internal_error: { status: 500, message: "An internal error occurred.", retryable: false },
  ai_invalid_response: { status: 502, message: "The assistant service returned an invalid response.", retryable: true },
  ai_unavailable: { status: 503, message: "The assistant is temporarily unavailable. Please retry.", retryable: true },
  ai_mode_mismatch: { status: 503, message: "The assistant service is misconfigured.", retryable: false },
  database_unavailable: { status: 503, message: "The service is temporarily unavailable. Please retry.", retryable: true },
  ai_timeout: { status: 504, message: "The assistant did not answer in time. Please retry.", retryable: true },
};

const FRENCH: Record<ErrorCode, string> = {
  invalid_json: "Le corps de la requête contient du JSON invalide.",
  invalid_request: "La requête ne respecte pas le contrat de l’API.",
  message_too_long: "Le message est trop long.",
  forbidden_identity: "Cette identité n’est pas autorisée à utiliser l’assistant.",
  not_found: "Ressource introuvable.",
  message_not_found: "Aucune réponse ne correspond à ce message_id dans cette session pour cet utilisateur.",
  official_api_disabled: "Ressource introuvable.",
  payload_too_large: "Le corps de la requête est trop volumineux.",
  unsupported_media_type: "Le type de contenu doit être application/json.",
  internal_error: "Une erreur interne est survenue.",
  ai_invalid_response: "L’assistant a renvoyé une réponse invalide.",
  ai_unavailable: "L’assistant est temporairement indisponible. Veuillez réessayer.",
  ai_mode_mismatch: "Le service de l’assistant est mal configuré.",
  database_unavailable: "Le service est temporairement indisponible. Veuillez réessayer.",
  ai_timeout: "L’assistant n’a pas répondu à temps. Veuillez réessayer.",
};

/** A failure that maps to a sanitized official error response. */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    readonly details?: ContractIssue[],
    readonly language: NonNullable<AnswerLanguage> = "fr",
    options?: ErrorOptions,
  ) {
    super(code, options);
    this.name = "AppError";
    this.status = CATALOG[code].status;
  }
}

export function errorBody(err: AppError, requestId: string): OfficialErrorResponse {
  const entry = CATALOG[err.code];
  return {
    error: {
      code: err.code,
      message: err.language === "en" ? entry.message : FRENCH[err.code],
      request_id: requestId,
      retryable: entry.retryable,
      ...(err.details && err.details.length > 0 ? { details: err.details } : {}),
    },
  };
}

export function fromAiFailure(failure: AiFailure): AppError {
  switch (failure) {
    case "timeout":
      return new AppError("ai_timeout");
    case "unavailable":
    case "aborted":
      return new AppError("ai_unavailable");
    case "mode_mismatch":
      return new AppError("ai_mode_mismatch");
    case "invalid_response":
    case "rejected":
    case "auth":
      return new AppError("ai_invalid_response");
    case "request_invalid":
      return new AppError("internal_error");
  }
}
