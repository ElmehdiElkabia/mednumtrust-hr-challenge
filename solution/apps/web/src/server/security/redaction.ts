import "server-only";
import { EMAIL_PATTERN, isWorkEmail, STORAGE_DETECTORS, type Detector } from "./patterns";

export const REDACTED = "[REDACTED]";

export type RedactionResult = { text: string; rules: string[] };

/** Replaces every match of the detectors; returns the rules that fired. */
export function redactWith(text: string, detectors: Detector[], workEmailDomains: string[], marker = REDACTED): RedactionResult {
  const rules = new Set<string>();
  let out = text;
  for (const { rule, pattern } of detectors) {
    out = out.replace(pattern, () => {
      rules.add(rule);
      return marker;
    });
  }
  out = out.replace(EMAIL_PATTERN, (match) => {
    if (isWorkEmail(match, workEmailDomains)) return match;
    rules.add("personal_email");
    return marker;
  });
  return { text: out, rules: [...rules] };
}

/**
 * Redaction applied before anything is stored (messages, corrections,
 * telemetry details): restricted identifiers and secrets typed by users or
 * returned by services never reach the database in clear text.
 */
export function redactForStorage(text: string, workEmailDomains: string[]): RedactionResult {
  return redactWith(text, STORAGE_DETECTORS, workEmailDomains);
}

/** Log-safe version of a short string: redacted and truncated. */
export function redactForLog(text: string, workEmailDomains: string[], max = 200): string {
  const { text: redacted } = redactForStorage(text, workEmailDomains);
  return redacted.length > max ? `${redacted.slice(0, max)}…` : redacted;
}
