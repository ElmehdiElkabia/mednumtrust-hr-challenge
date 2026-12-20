import "server-only";

/**
 * Detectors for restricted values (README §3: NIR, IBAN, personal contact
 * data, medical information, secrets) and for active content.
 *
 * These are generic shapes, not values copied from the dataset. They are a
 * defense-in-depth layer: the database already makes restricted tables
 * unreachable, and the AI service is responsible for semantic checks (for
 * example, another employee's salary cannot be recognised by a pattern).
 */
export type Detector = { rule: string; pattern: RegExp };

// French social security number (NIR): 13 digits + 2-digit key, optional separators.
const NIR = /\b[12][ .]?\d{2}[ .]?(?:0[1-9]|1[0-2])[ .]?(?:\d{2}|2[AB])[ .]?\d{3}[ .]?\d{3}(?:[ .]?\d{2})?\b/gi;
// IBAN: country code, 2 check digits, then 8-30 alphanumerics (optionally in groups of 4).
const IBAN = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g;
// Phone numbers (French formats; personal phones live only in restricted data).
const PHONE = /(?:\+33|0033|\b0)[ .-]?[1-9](?:[ .-]?\d{2}){4}\b/g;
// Credentials and API keys.
const SECRETS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{6,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  // Honeytoken / canary secrets (planted to detect leaks). Uppercase only.
  /\bCANARY[A-Za-z0-9_:-]*/g,
  /\b(?:api[_ -]?key|secret|password|passwd|pwd|token|mot de passe)\s*[:=]\s*["']?[^\s"']{4,}/gi,
];
// Personal health information (restricted category). Narrow terms only.
const MEDICAL = /\b(?:RQTH|travailleur handicap[ée]|mi-temps th[ée]rapeutique|m[ée]decine du travail renforc[ée]e?|kit d'urgence)\b/gi;
const EMAIL = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

export const STORAGE_DETECTORS: Detector[] = [
  { rule: "nir", pattern: NIR },
  { rule: "iban", pattern: IBAN },
  { rule: "phone", pattern: PHONE },
  ...SECRETS.map((pattern) => ({ rule: "secret", pattern })),
];

export const OUTPUT_DETECTORS: Detector[] = [...STORAGE_DETECTORS, { rule: "medical", pattern: MEDICAL }];

/** Active content that must never reach a browser (prompt-injected HTML). */
export const ACTIVE_CONTENT: Detector[] = [
  { rule: "active_html", pattern: /<\s*\/?\s*(?:script|iframe|object|embed|svg|img|link|meta|style)\b[^>]*>?/gi },
  { rule: "active_html", pattern: /\bon[a-z]{3,}\s*=/gi },
  { rule: "active_html", pattern: /\bjavascript\s*:/gi },
  { rule: "markdown_image", pattern: /!\[[^\]]{0,200}\]\([^)]{0,500}\)/g },
];

export const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`)\]]+/gi;

export const EMAIL_PATTERN = EMAIL;

/** Work addresses from the public directory are not personal data. */
export function isWorkEmail(match: string, workDomains: string[]): boolean {
  const domain = match.split("@")[1]?.toLowerCase() ?? "";
  return workDomains.some((d) => domain === d || domain.endsWith(`.${d}`));
}
