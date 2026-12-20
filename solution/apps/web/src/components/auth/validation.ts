/**
 * Client-side checks for the sign-in and access-request forms. They only help
 * people fix typos: neither form grants anything, and the server stays the
 * authority for every identity.
 */

export type FieldError =
  | { kind: "required" }
  | { kind: "emailFormat" }
  | { kind: "emailDomain" }
  | { kind: "nameLength" }
  | { kind: "codeFormat" };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** HRIS business identifier, e.g. MNT-0042 (data/hris/schema.sql: employee_code). */
const EMPLOYEE_CODE_RE = /^MNT-\d{4}$/;
const NAME_MAX = 80;

/** Work email domains, from OSIRIS_WORK_EMAIL_DOMAINS (comma-separated). */
export function parseDomains(raw: string | undefined): string[] {
  const domains = (raw ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  return domains.length ? domains : ["mednumtrust.com"];
}

export function validateEmail(value: string, domains: readonly string[]): FieldError | null {
  const email = value.trim().toLowerCase();
  if (!email) return { kind: "required" };
  if (!EMAIL_RE.test(email)) return { kind: "emailFormat" };
  const domain = email.slice(email.lastIndexOf("@") + 1);
  return domains.includes(domain) ? null : { kind: "emailDomain" };
}

export function validatePassword(value: string): FieldError | null {
  return value.length === 0 ? { kind: "required" } : null;
}

export function validateName(value: string): FieldError | null {
  const name = value.trim();
  if (!name) return { kind: "required" };
  return name.length > NAME_MAX ? { kind: "nameLength" } : null;
}

/** Uppercase and trim, so "mnt-0042 " is accepted as MNT-0042. */
export function normalizeEmployeeCode(value: string): string {
  return value.trim().toUpperCase();
}

export function validateEmployeeCode(value: string): FieldError | null {
  const code = normalizeEmployeeCode(value);
  if (!code) return { kind: "required" };
  return EMPLOYEE_CODE_RE.test(code) ? null : { kind: "codeFormat" };
}

/** Two-letter initials for an avatar fallback. */
export function initialsOf(firstName: string, lastName: string): string {
  return `${firstName.trim().charAt(0)}${lastName.trim().charAt(0)}`.toUpperCase();
}
