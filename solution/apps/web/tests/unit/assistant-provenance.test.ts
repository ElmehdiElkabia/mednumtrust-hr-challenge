import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "@/components/assistant/demo-data";
import { answerParts, provenanceEntries, setAsideDocuments, splitAroundSnippet, turnStatus } from "@/components/assistant/provenance";
import type { AssistantTurn } from "@/components/assistant/types";
import type { OfficialChatResponse } from "@/types/contracts.generated";

const base: OfficialChatResponse = {
  answer: "",
  refused: false,
  needs_clarification: false,
  sql: null,
  sql_result: null,
  sources: [],
  retrieved: [],
  rewritten_question: null,
  message_id: "00000000-0000-4000-8000-000000000000",
};
const turn = (response: Partial<OfficialChatResponse> | null): AssistantTurn => ({
  id: "t",
  question: "q",
  response: response ? { ...base, ...response } : null,
});
const demoTurns = DEMO_DATA.turnsByConversation["c-teletravail"]!;

describe("assistant provenance", () => {
  it("gives every state exactly one status, refusal winning over clarification", () => {
    expect(turnStatus(turn(null))).toBe("unavailable");
    expect(turnStatus(turn({}))).toBe("answered");
    expect(turnStatus(turn({ needs_clarification: true }))).toBe("clarification");
    expect(turnStatus(turn({ refused: true, needs_clarification: true }))).toBe("refused");
  });

  it("numbers cited documents first and the SQL last, so [n] markers resolve", () => {
    const entries = provenanceEntries(
      turn({ sources: [{ source_id: "a.pdf" }, { source_id: "b.pdf" }], sql: "SELECT 1", sql_result: { columns: ["x"], rows: [[1]] } }),
      {},
    );
    expect(entries.map((e) => [e.n, e.kind, e.key])).toEqual([
      [1, "document", "doc-0"],
      [2, "document", "doc-1"],
      [3, "sql", "sql"],
    ]);
    expect(provenanceEntries(turn(null), {})).toEqual([]);
  });

  it("splits [n] markers out of plain text and keeps the punctuation", () => {
    expect(answerParts("Trois jours [1]. Indemnité [2].")).toEqual([
      { kind: "text", text: "Trois jours" },
      { kind: "marker", n: 1 },
      { kind: "text", text: ". Indemnité" },
      { kind: "marker", n: 2 },
      { kind: "text", text: "." },
    ]);
    expect(answerParts("<img src=x onerror=alert(1)>")).toEqual([{ kind: "text", text: "<img src=x onerror=alert(1)>" }]);
  });

  it("lists an archived document that retrieval found but the answer did not cite, once", () => {
    const [first] = demoTurns;
    const aside = setAsideDocuments(first!, DEMO_DATA.documents);
    expect(aside.map((a) => [a.meta.title, a.replacedBy?.title])).toEqual([["Politique de télétravail", "Politique de Télétravail v3 (2026)"]]);
    const cited = turn({ sources: [{ source_id: "Intranet/politique-teletravail-v2.html" }], retrieved: [{ source_id: "Intranet/politique-teletravail-v2.html" }] });
    expect(setAsideDocuments(cited, DEMO_DATA.documents)).toEqual([]);
  });

  it("finds each demo snippet inside its passage so the cited span can be highlighted", () => {
    for (const t of demoTurns) {
      for (const source of t.response?.sources ?? []) {
        const passage = DEMO_DATA.documents[source.source_id]?.passages?.[source.locator ?? ""];
        expect(passage, source.locator ?? "").toBeDefined();
        expect(splitAroundSnippet(passage!.text, source.snippet)).not.toBeNull();
      }
    }
    expect(splitAroundSnippet("abc", "zz")).toBeNull();
    expect(splitAroundSnippet("abc", null)).toBeNull();
  });

  it("keeps every [n] marker in the demo answers pointing at a real entry", () => {
    for (const t of demoTurns) {
      const entries = provenanceEntries(t, DEMO_DATA.documents);
      for (const part of answerParts(t.response?.answer ?? "")) {
        if (part.kind === "marker") expect(entries[part.n - 1], `${t.id} [${part.n}]`).toBeDefined();
      }
    }
  });
});
