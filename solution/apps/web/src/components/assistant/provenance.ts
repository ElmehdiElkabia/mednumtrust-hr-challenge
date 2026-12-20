import type { AssistantTurn, DocumentMeta, ProvenanceEntry, SetAsideDocument, TurnStatus } from "./types";

/** One label form per state: waiting, answered, refused, needs clarification, no answer. */
export function turnStatus(turn: AssistantTurn): TurnStatus {
  const r = turn.response;
  if (!r) return turn.pending ? "pending" : "unavailable";
  if (r.refused) return "refused";
  if (r.needs_clarification) return "clarification";
  return "answered";
}

/** Cited documents first (in citation order), then the SQL that ran. */
export function provenanceEntries(turn: AssistantTurn, documents: Record<string, DocumentMeta>): ProvenanceEntry[] {
  const r = turn.response;
  if (!r) return [];
  const entries: ProvenanceEntry[] = r.sources.map((source, i) => ({
    key: `doc-${i}`,
    n: i + 1,
    kind: "document",
    source,
    meta: documents[source.source_id],
  }));
  if (r.sql) entries.push({ key: "sql", n: entries.length + 1, kind: "sql", sql: r.sql, result: r.sql_result });
  return entries;
}

/** Archived documents that retrieval found but the answer did not cite. */
export function setAsideDocuments(turn: AssistantTurn, documents: Record<string, DocumentMeta>): SetAsideDocument[] {
  const r = turn.response;
  if (!r) return [];
  const cited = new Set(r.sources.map((s) => s.source_id));
  const seen = new Set<string>();
  const out: SetAsideDocument[] = [];
  for (const item of r.retrieved) {
    const meta = documents[item.source_id];
    if (!meta || meta.status !== "archived" || cited.has(item.source_id) || seen.has(item.source_id)) continue;
    seen.add(item.source_id);
    out.push({ sourceId: item.source_id, meta, replacedBy: meta.supersededBy ? documents[meta.supersededBy] : undefined });
  }
  return out;
}

export type AnswerPart = { kind: "text"; text: string } | { kind: "marker"; n: number };

/** Splits answer text on [n] markers. Plain text only: answers never render HTML. */
export function answerParts(answer: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  const re = /\s?\[(\d{1,2})\]/g;
  let last = 0;
  for (const m of answer.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ kind: "text", text: answer.slice(last, at) });
    parts.push({ kind: "marker", n: Number(m[1]) });
    last = at + m[0].length;
  }
  if (last < answer.length) parts.push({ kind: "text", text: answer.slice(last) });
  return parts;
}

/** Splits a passage around the cited snippet so it can be highlighted; null when it is not found. */
export function splitAroundSnippet(text: string, snippet: string | null | undefined): [string, string, string] | null {
  if (!snippet) return null;
  const at = text.indexOf(snippet);
  if (at < 0) return null;
  return [text.slice(0, at), snippet, text.slice(at + snippet.length)];
}
