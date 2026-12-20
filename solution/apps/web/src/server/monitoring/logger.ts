import "server-only";
import { redactForLog } from "@/server/security/redaction";

/**
 * Structured JSON logger (one line per event on stdout).
 *
 * Rules: log identifiers, categories, counts and timings only. Never pass
 * user messages, answers, SQL, corrections, credentials or raw errors. As a
 * safety net every string field is redacted and truncated anyway.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, string | number | boolean | null | undefined>;
export type Logger = {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
};

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(opts: {
  level: LogLevel;
  workEmailDomains: string[];
  write?: (line: string) => void;
}): Logger {
  const write = opts.write ?? ((line: string) => process.stdout.write(`${line}\n`));
  const emit = (level: LogLevel, event: string, fields: LogFields = {}) => {
    if (ORDER[level] < ORDER[opts.level]) return;
    const safe: Record<string, string | number | boolean | null> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      safe[key] = typeof value === "string" ? redactForLog(value, opts.workEmailDomains) : value;
    }
    write(JSON.stringify({ ts: new Date().toISOString(), level, service: "osiris-web", event, ...safe }));
  };
  return {
    debug: (e, f) => emit("debug", e, f),
    info: (e, f) => emit("info", e, f),
    warn: (e, f) => emit("warn", e, f),
    error: (e, f) => emit("error", e, f),
  };
}

/** Error description safe for logs: class and code, never the message text. */
export function errorKind(err: unknown): string {
  if (err && typeof err === "object") {
    const code = (err as { code?: unknown }).code;
    const name = (err as { name?: unknown }).name;
    return [typeof name === "string" ? name : "Error", typeof code === "string" ? code : null].filter(Boolean).join(":");
  }
  return typeof err;
}
