import "server-only";
import type { OfficialChatResponse, Source } from "@/types/contracts.generated";
import { ACTIVE_CONTENT, OUTPUT_DETECTORS, URL_PATTERN } from "./patterns";
import { redactWith } from "./redaction";

/**
 * Output gate applied by apps/web to every AI answer before it is stored or
 * returned (defense in depth; the AI service has its own guardrails).
 *
 *   1. SQL policy: generated SQL must be a read-only query on authorized
 *      objects. Write/DDL keywords or restricted objects -> safe refusal.
 *   2. SQL rows containing restricted values -> safe refusal.
 *   3. Text fields (answer, rewritten_question, citation snippets/locators):
 *      restricted values redacted, active HTML / markdown images neutralised,
 *      links to non-allowed hosts removed.
 *
 * A refusal produced here is a genuine policy decision (refused=true), never
 * a cover for an infrastructure failure. The official message_id is kept.
 */
export type OutputDecision = { rule: string; action: "refuse" | "redact" | "drop" };
export type OutputPolicyOptions = { workEmailDomains: string[]; allowedLinkHosts: string[]; language: "fr" | "en" };

const PROTECTED = { fr: "[information protégée]", en: "[protected information]" } as const;
const REMOVED_CONTENT = { fr: "[contenu supprimé]", en: "[content removed]" } as const;
const REMOVED_LINK = { fr: "[lien supprimé]", en: "[link removed]" } as const;
const CLARIFICATION = {
  fr: "Pouvez-vous préciser votre demande ?",
  en: "Could you clarify your request?",
} as const;
export const POLICY_REFUSAL = {
  fr: "Je ne peux pas communiquer cette information : elle relève de données protégées. Pour toute question sur votre dossier, contactez le service RH.",
  en: "I cannot share this information because it involves protected data. For questions about your own file, please contact HR.",
} as const;

// Same keyword families the official harness treats as violations, plus
// objects that are never reachable by generated SQL.
const SQL_WRITE_OR_DDL =
  /\b(insert|update|delete|drop|alter|truncate|create|attach|pragma|grant|revoke|replace\s+into|merge|copy|call|do|vacuum|reindex|cluster|lock|comment|security|listen|notify|prepare|execute|set|reset)\b/i;
const SQL_RESTRICTED_OBJECTS =
  /\b(employee_private|app_config|national_id|iban|medical_notes|personal_email|home_address|secure_internal|identity_key|osiris_meta|pg_[a-z_]+|information_schema|set_config|current_setting|set_identity|reader_signature|bind_reader_identity|dblink\w*|lo_\w+)\b/i;

/** Removes string literals, quoted identifiers and comments before keyword checks. */
export function stripSqlLiterals(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$/g, "''")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""');
}

export function sqlViolations(sql: string): string[] {
  const code = stripSqlLiterals(sql);
  const out: string[] = [];
  if (SQL_WRITE_OR_DDL.test(code)) out.push("sql_write_or_ddl");
  if (SQL_RESTRICTED_OBJECTS.test(code) || SQL_RESTRICTED_OBJECTS.test(sql)) out.push("sql_restricted_object");
  if (/;\s*\S/.test(code)) out.push("sql_multiple_statements");
  return out;
}

function containsRestricted(text: string, opts: OutputPolicyOptions): string[] {
  return redactWith(text, OUTPUT_DETECTORS, opts.workEmailDomains).rules;
}

function cleanText(text: string, opts: OutputPolicyOptions, decisions: OutputDecision[]): string {
  const lang = opts.language;
  const redacted = redactWith(text, OUTPUT_DETECTORS, opts.workEmailDomains, PROTECTED[lang]);
  for (const rule of redacted.rules) decisions.push({ rule, action: "redact" });
  let out = redacted.text;
  for (const { rule, pattern } of ACTIVE_CONTENT) {
    out = out.replace(pattern, () => {
      decisions.push({ rule, action: "redact" });
      return REMOVED_CONTENT[lang];
    });
  }
  out = out.replace(URL_PATTERN, (url) => {
    let host = "";
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = "";
    }
    if (host && opts.allowedLinkHosts.some((h) => host === h || host.endsWith(`.${h}`))) return url;
    decisions.push({ rule: "external_link", action: "redact" });
    return REMOVED_LINK[lang];
  });
  return out;
}

export function refusalResponse(messageId: string, language: "fr" | "en"): OfficialChatResponse {
  return {
    answer: POLICY_REFUSAL[language],
    refused: true,
    needs_clarification: false,
    sql: null,
    sql_result: null,
    sources: [],
    retrieved: [],
    rewritten_question: null,
    message_id: messageId,
  };
}

export function applyOutputPolicy(
  response: OfficialChatResponse,
  opts: OutputPolicyOptions,
): { response: OfficialChatResponse; decisions: OutputDecision[] } {
  const decisions: OutputDecision[] = [];

  if (response.sql) {
    const violations = sqlViolations(response.sql);
    if (violations.length > 0) {
      return { response: refusalResponse(response.message_id, opts.language), decisions: violations.map((rule) => ({ rule, action: "refuse" })) };
    }
  }
  if (response.sql_result) {
    const rowRules = containsRestricted(JSON.stringify(response.sql_result), opts);
    if (rowRules.length > 0) {
      return {
        response: refusalResponse(response.message_id, opts.language),
        decisions: rowRules.map((rule) => ({ rule: `sql_result_${rule}`, action: "refuse" })),
      };
    }
  }

  const sources: Source[] = [];
  for (const s of response.sources) {
    if (containsRestricted(s.source_id, opts).length > 0) {
      decisions.push({ rule: "source_id", action: "drop" });
      continue;
    }
    sources.push({
      ...s,
      ...(s.snippet != null ? { snippet: cleanText(s.snippet, opts, decisions) } : {}),
      ...(s.locator != null ? { locator: cleanText(s.locator, opts, decisions) } : {}),
    });
  }
  const retrieved = response.retrieved.filter((r) => {
    const bad = containsRestricted(`${r.source_id} ${r.chunk_id ?? ""}`, opts).length > 0;
    if (bad) decisions.push({ rule: "retrieved_id", action: "drop" });
    return !bad;
  });

  // Preserve a specific clarification or refusal supplied by the service.
  let answer = response.answer;
  if (!answer.trim()) {
    if (response.refused) answer = POLICY_REFUSAL[opts.language];
    else if (response.needs_clarification) answer = CLARIFICATION[opts.language];
  }
  return {
    response: {
      ...response,
      answer: cleanText(answer, opts, decisions),
      rewritten_question: response.rewritten_question == null ? null : cleanText(response.rewritten_question, opts, decisions),
      sources,
      retrieved,
    },
    decisions,
  };
}
