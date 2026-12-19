import "server-only";
import type {
  AgentsChatRequest,
  FeedbackProcessRequest,
  FeedbackProcessResponse,
  ServiceHealth,
} from "@/types/contracts.generated";
import { validate, type ValidatedChatResponse } from "@/server/contracts/validators";
import type { Logger } from "@/server/monitoring/logger";

/**
 * Categories of AI-service failures. These are infrastructure problems, never
 * assistant decisions: a refusal or an abstention is a normal 200 response
 * from the AI service with refused=true / an abstaining answer.
 */
export type AiFailure =
  | "timeout" //            no answer within the time budget
  | "unavailable" //        connection refused/reset, DNS failure, HTTP 5xx/503
  | "invalid_response" //   answer does not match the contract or echoes a wrong message_id
  | "rejected" //           HTTP 4xx: apps/web sent something the service refused (a bug)
  | "auth" //               HTTP 401/403: internal token mismatch (configuration)
  | "mode_mismatch" //      service mode (mock/real) differs from OSIRIS_AI_MODE
  | "aborted" //            the caller went away
  | "request_invalid"; //   apps/web built a request that violates the contract (a bug)

export class AiServiceError extends Error {
  constructor(
    readonly failure: AiFailure,
    readonly status: number | null = null,
  ) {
    super(`AI service failure: ${failure}${status ? ` (HTTP ${status})` : ""}`);
    this.name = "AiServiceError";
  }
}

export type CallOptions = { requestId: string; signal?: AbortSignal };
export type Timed<T> = { body: T; latencyMs: number };

/**
 * The seam between the gateway and the AI implementation. The development
 * stub and the real apps/agents service both sit behind the same HTTP
 * contract, so switching is configuration only (OSIRIS_AI_SERVICE_URL, OSIRIS_AI_MODE).
 */
export interface AiService {
  readonly mode: "real" | "mock";
  chat(req: AgentsChatRequest, opts: CallOptions): Promise<Timed<ValidatedChatResponse>>;
  learnFromFeedback(req: FeedbackProcessRequest, opts: CallOptions): Promise<Timed<FeedbackProcessResponse>>;
  health(kind: "health" | "ready", opts: CallOptions): Promise<ServiceHealth>;
}

export type HttpAiConfig = {
  baseUrl: string;
  token: string;
  mode: "real" | "mock";
  chatTimeoutMs: number;
  feedbackTimeoutMs: number;
  healthTimeoutMs: number;
  /** How long a successful mode check is trusted before re-checking /health. */
  modeCheckTtlMs?: number;
};

export const MAX_RESPONSE_BYTES = 2_000_000;

/** Count the actual (decompressed) bytes, even with no Content-Length. */
async function readResponse(response: Response): Promise<string> {
  const invalid = () => new AiServiceError("invalid_response", response.status);
  if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw invalid();
  }
  if (!response.body) throw invalid();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (!done) size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw invalid();
      try {
        text += decoder.decode(value, { stream: !done });
      } catch {
        throw invalid();
      }
      if (done) return text;
    }
  } catch (err) {
    void reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
}
// Errors that prove the request never reached the service: retrying is safe.
const NOT_DELIVERED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

function networkCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let i = 0; i < 4 && current; i++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Legacy ok responses need no flag. A degraded service must confirm readiness. */
export function isOperational(h: ServiceHealth): boolean {
  return h.status === "ok" ? h.ready !== false : h.status === "degraded" && h.ready === true;
}

export class HttpAiService implements AiService {
  readonly mode: "real" | "mock";
  private modeCheckedUntil = 0;

  constructor(
    private readonly config: HttpAiConfig,
    private readonly logger: Logger,
  ) {
    this.mode = config.mode;
  }

  async chat(req: AgentsChatRequest, opts: CallOptions): Promise<Timed<ValidatedChatResponse>> {
    const checked = validate.agentsChatRequest(req);
    if (!checked.ok) throw new AiServiceError("request_invalid");
    // Inference has no side effect on our data, but a delivered request may
    // still cost tokens: only retry when the request was never delivered.
    const result = await this.post("/v1/chat", req, this.config.chatTimeoutMs, opts, 1);
    const parsed = validate.agentsChatResponse(result.json);
    if (!parsed.ok) {
      this.logger.warn("ai.invalid_response", { request_id: opts.requestId, endpoint: "chat", issues: parsed.issues.length });
      throw new AiServiceError("invalid_response");
    }
    if (parsed.value.response.message_id !== req.message_id) {
      this.logger.warn("ai.message_id_mismatch", { request_id: opts.requestId });
      throw new AiServiceError("invalid_response");
    }
    return { body: parsed.value, latencyMs: result.latencyMs };
  }

  async learnFromFeedback(req: FeedbackProcessRequest, opts: CallOptions): Promise<Timed<FeedbackProcessResponse>> {
    const checked = validate.feedbackProcessRequest(req);
    if (!checked.ok) throw new AiServiceError("request_invalid");
    // Never retried: the service may already have stored knowledge.
    const result = await this.post("/v1/feedback/learn", req, this.config.feedbackTimeoutMs, opts, 0);
    const parsed = validate.feedbackProcessResponse(result.json);
    if (!parsed.ok) {
      this.logger.warn("ai.invalid_response", { request_id: opts.requestId, endpoint: "feedback", issues: parsed.issues.length });
      throw new AiServiceError("invalid_response");
    }
    return { body: parsed.value, latencyMs: result.latencyMs };
  }

  async health(kind: "health" | "ready", opts: CallOptions): Promise<ServiceHealth> {
    const timeout = AbortSignal.timeout(this.config.healthTimeoutMs);
    let h = await this.readHealth(kind, opts, timeout);
    // Liveness may only describe degradation. Ask the readiness endpoint
    // before sending user data, unless the service explicitly refused traffic.
    if (kind === "health" && h.mode === this.mode && h.status === "degraded" && h.ready === undefined) {
      h = await this.readHealth("ready", opts, timeout);
    }
    if (h.mode !== this.mode || h.status !== "ok" || h.ready === false) this.modeCheckedUntil = 0;
    if (!isOperational(h)) throw new AiServiceError("unavailable", 200);
    return h;
  }

  private async readHealth(kind: "health" | "ready", opts: CallOptions, timeout: AbortSignal): Promise<ServiceHealth> {
    // GET is safe and idempotent: up to two retries on network errors.
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { status, json } = await this.request("GET", `/${kind}`, undefined, timeout, opts);
        if (status !== 200) throw new AiServiceError("unavailable", status);
        const parsed = validate.serviceHealth(json);
        if (!parsed.ok) throw new AiServiceError("invalid_response", status);
        return parsed.value;
      } catch (err) {
        this.modeCheckedUntil = 0;
        lastError = err;
        if (err instanceof AiServiceError && err.failure !== "unavailable") break;
        if (err instanceof AiServiceError && err.status !== null) break; // a real HTTP answer: no retry
        if (opts.signal?.aborted) break;
      }
    }
    throw lastError instanceof AiServiceError ? lastError : new AiServiceError("unavailable");
  }

  /** Refuses to talk to a service whose mode differs from the configured one. */
  private async ensureMode(opts: CallOptions, deadline: AbortSignal): Promise<void> {
    if (Date.now() < this.modeCheckedUntil) return;
    let h: ServiceHealth;
    try {
      const signal = opts.signal ? AbortSignal.any([opts.signal, deadline]) : deadline;
      h = await this.health("health", { ...opts, signal });
    } catch (err) {
      if (opts.signal?.aborted) throw new AiServiceError("aborted");
      if (deadline.aborted) throw new AiServiceError("timeout");
      // A liveness endpoint that does not answer in time means "unavailable".
      if (err instanceof AiServiceError && err.failure === "timeout") throw new AiServiceError("unavailable");
      throw err;
    }
    if (h.mode !== this.config.mode) {
      this.logger.error("ai.mode_mismatch", { request_id: opts.requestId, expected: this.config.mode, reported: h.mode });
      throw new AiServiceError("mode_mismatch");
    }
    if (h.status === "ok") this.modeCheckedUntil = Date.now() + (this.config.modeCheckTtlMs ?? 30_000);
  }

  private async post(path: string, body: unknown, timeoutMs: number, opts: CallOptions, retries: number) {
    // One budget for the preflight, delivery attempts and response body.
    const deadline = AbortSignal.timeout(timeoutMs);
    await this.ensureMode(opts, deadline);
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await this.request("POST", path, body, deadline, opts);
        if (res.status === 200) return res;
        throw this.classifyStatus(res.status, opts, path);
      } catch (err) {
        const code = networkCode(err);
        if (attempt < retries && !deadline.aborted && code && NOT_DELIVERED.has(code) && !opts.signal?.aborted) {
          this.logger.warn("ai.retry_not_delivered", { request_id: opts.requestId, endpoint: path, code });
          continue;
        }
        if (err instanceof AiServiceError && (err.failure === "timeout" || err.failure === "unavailable" || err.failure === "aborted")) {
          this.modeCheckedUntil = 0;
        }
        throw err;
      }
    }
  }

  private classifyStatus(status: number, opts: CallOptions, path: string): AiServiceError {
    this.logger.warn("ai.http_error", { request_id: opts.requestId, endpoint: path, status });
    if (status === 401 || status === 403) return new AiServiceError("auth", status);
    if (status === 504) return new AiServiceError("timeout", status);
    if (status >= 500) return new AiServiceError("unavailable", status);
    return new AiServiceError("rejected", status);
  }

  private async request(method: "GET" | "POST", path: string, body: unknown, timeout: AbortSignal, opts: CallOptions) {
    if (opts.signal?.aborted) throw new AiServiceError("aborted");
    if (timeout.aborted) throw new AiServiceError("timeout");
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    const started = performance.now();
    let response: Response;
    try {
      response = await fetch(`${this.config.baseUrl}${path}`, {
        method,
        signal,
        headers: {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          "x-internal-token": this.config.token,
          "x-request-id": opts.requestId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
      });
    } catch (err) {
      throw this.transportError(err, timeout, opts);
    }
    // A failed upstream status is authoritative, even if its error stream
    // hangs or contains malformed JSON. Never expose the error body.
    if (response.status !== 200) {
      void response.body?.cancel().catch(() => {});
      return { status: response.status, json: null, latencyMs: Math.round(performance.now() - started) };
    }
    let text: string;
    try {
      text = await readResponse(response);
    } catch (err) {
      if (err instanceof AiServiceError) throw err;
      throw this.transportError(err, timeout, opts);
    }
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      throw new AiServiceError("invalid_response", 200);
    }
    return { status: response.status, json, latencyMs: Math.round(performance.now() - started) };
  }

  private transportError(err: unknown, timeout: AbortSignal, opts: CallOptions): unknown {
    if (err instanceof AiServiceError) return err;
    if (opts.signal?.aborted) return new AiServiceError("aborted");
    if (timeout.aborted) return new AiServiceError("timeout");
    const code = networkCode(err);
    // Keep the code so post() can decide whether a retry is safe.
    return Object.assign(new AiServiceError("unavailable"), { code });
  }
}
