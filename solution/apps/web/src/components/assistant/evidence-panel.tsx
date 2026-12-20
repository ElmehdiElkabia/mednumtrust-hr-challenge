"use client";

import { PanelRight } from "lucide-react";
import { SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { Copy } from "./copy";
import { splitAroundSnippet } from "./provenance";
import type { AssistantTurn, DocumentMeta, Lang, ProvenanceEntry } from "./types";

interface EvidencePanelProps {
  t: Copy;
  lang: Lang;
  turn: AssistantTurn | null;
  entry: ProvenanceEntry | null;
  documents: Record<string, DocumentMeta>;
  chunkLabels: Record<string, string>;
  /** True inside the narrow-screen sheet: the title labels the dialog and a close button sits top right. */
  inSheet?: boolean;
}

function Tag({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span className={cn("rounded-sm border px-2 py-0.5 text-label font-semibold", muted ? "border-n-2 bg-n-2 text-n-6" : "border-n-4 bg-card text-n-8")}>
      {children}
    </span>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 text-label font-semibold tracking-[0.12em] text-n-6 uppercase">{children}</h3>;
}

const scoreTone = (score: number, archived: boolean) =>
  archived ? "bg-n-3" : score >= 0.8 ? "bg-n-8" : score >= 0.6 ? "bg-n-6" : "bg-n-4";

/** The proof for the selected label entry: the exact passage or the query that ran. */
export function EvidencePanel({ t, lang, turn, entry, documents, chunkLabels, inSheet }: EvidencePanelProps) {
  const fmt = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // The header repeats the marker that opened the panel, so the panel visibly answers it.
  const title = entry ? (
    <>
      <span aria-hidden className="grid h-[18px] min-w-[18px] place-items-center rounded-sm bg-proof-ink px-1 font-mono text-[11px] leading-none font-semibold text-n-0">
        {entry.n}
      </span>
      <span aria-hidden>{t.sourceWord}</span>
      <span className="sr-only">{t.evidenceSource(entry.n)}</span>
    </>
  ) : (
    t.evidence
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div className={cn("flex h-14 shrink-0 items-center justify-between border-b border-n-2 px-6", inSheet && "pr-14")}>
        {inSheet ? (
          <SheetTitle className="flex items-center gap-2 text-[15px] font-semibold">{title}</SheetTitle>
        ) : (
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">{title}</h2>
        )}
      </div>

      {!turn || !entry ? (
        <div className="flex flex-col items-start gap-3 px-6 py-8 text-ui text-n-6">
          <PanelRight className="size-5 text-n-4" strokeWidth={1.5} aria-hidden />
          <p className="max-w-[32ch]">{t.evidenceEmpty}</p>
        </div>
      ) : (
        <div key={`${turn.id}:${entry.key}`} className="min-h-0 flex-1 overflow-y-auto px-6 py-5 animate-in fade-in-0 slide-in-from-right-2 duration-300">
          {entry.kind === "document" ? <DocumentEvidence t={t} entry={entry} /> : <SqlEvidence t={t} entry={entry} />}

          {turn.response && turn.response.retrieved.length > 0 ? (
            <section className="mt-8">
              <Heading>{t.retrieved}</Heading>
              <ul>
                {turn.response.retrieved.map((item, i) => {
                  const meta = documents[item.source_id];
                  const archived = meta?.status === "archived";
                  const score = item.score ?? 0;
                  const label = (item.chunk_id && chunkLabels[item.chunk_id]) || meta?.title || item.source_id;
                  return (
                    <li key={`${item.chunk_id ?? item.source_id}-${i}`} className="grid grid-cols-[1fr_84px_40px] items-center gap-2 border-b border-n-2 py-2 text-[12.5px]">
                      <span className={cn("truncate", archived ? "text-n-6 line-through decoration-n-5" : "text-n-8")}>
                        {label}
                        {archived ? <span className="sr-only"> ({t.archived})</span> : null}
                      </span>
                      <span aria-hidden className="h-1.5 bg-n-2">
                        <span className={cn("block h-1.5", scoreTone(score, archived))} style={{ width: `${Math.round(score * 100)}%` }} />
                      </span>
                      <span className="tabular text-right font-mono text-[11.5px] text-n-6">{item.score == null ? "–" : fmt.format(score)}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {turn.response?.rewritten_question ? (
            <section className="mt-8">
              <Heading>{t.rewritten}</Heading>
              <p className="text-ui text-n-7">{turn.response.rewritten_question}</p>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}

function DocumentEvidence({ t, entry }: { t: Copy; entry: Extract<ProvenanceEntry, { kind: "document" }> }) {
  const { source, meta } = entry;
  const passage = source.locator ? meta?.passages?.[source.locator] : undefined;
  const split = passage ? splitAroundSnippet(passage.text, source.snippet) : null;
  return (
    <section>
      <p className="font-serif text-[19px] leading-snug font-medium text-n-9 italic">{meta?.title ?? source.source_id}</p>
      <p className="mt-1 font-mono text-[11.5px] break-all text-n-6">
        {source.source_id}
        {source.locator ? ` · ${source.locator}` : ""}
      </p>
      {meta ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Tag muted={meta.status === "archived"}>{meta.status === "in_force" ? t.inForce : t.archived}</Tag>
          <Tag>{t.version(meta.version)}</Tag>
          <Tag>{meta.language.toUpperCase()}</Tag>
        </div>
      ) : null}

      <div className="mt-6">
        {passage ? <Heading>{passage.heading}</Heading> : null}
        <p className="max-w-[60ch] font-serif text-[15px] leading-[1.65] text-n-7">
          {split ? (
            <>
              {split[0]}
              <mark className="cited-span">{split[1]}</mark>
              {split[2]}
            </>
          ) : source.snippet ? (
            <mark className="cited-span">{source.snippet}</mark>
          ) : null}
        </p>
      </div>
    </section>
  );
}

const formatCell = (cell: string | number | boolean | null) => (cell === null ? "∅" : String(cell));

function SqlEvidence({ t, entry }: { t: Copy; entry: Extract<ProvenanceEntry, { kind: "sql" }> }) {
  return (
    <section>
      <p className="text-title font-semibold text-n-9">{t.hrDatabase}</p>
      <p className="mt-1 text-meta text-n-6">{t.sqlScope}</p>
      <div className="mt-6">
        <Heading>{t.executedQuery}</Heading>
        <pre className="rounded-sm border border-n-2 bg-n-1 px-3 py-2.5 font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-wrap text-n-8">
          <code>{entry.sql}</code>
        </pre>
      </div>
      {entry.result ? (
        <div className="mt-6">
          <Heading>{`${t.result} · ${t.rowCount(entry.result.rows.length)}`}</Heading>
          {entry.result.rows.length === 1 ? (
            // One row reads better as a column of named values than as a wide table.
            <dl className="grid grid-cols-[auto_1fr] border border-n-3">
              {entry.result.columns.map((c, i) => (
                <div key={c} className="col-span-2 grid grid-cols-subgrid border-b border-n-2 last:border-b-0">
                  <dt className="bg-n-1 px-2.5 py-1.5 font-mono text-[11px] text-n-6">{c}</dt>
                  <dd className="tabular px-2.5 py-1.5 font-mono text-[12.5px] text-n-9">{formatCell(entry.result!.rows[0]![i] ?? null)}</dd>
                </div>
              ))}
            </dl>
          ) : (
          <div className="overflow-x-auto border border-n-3">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-n-1">
                  {entry.result.columns.map((c) => (
                    <th key={c} scope="col" className="border-b border-n-3 px-2.5 py-1.5 font-mono text-[11px] font-medium text-n-6">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entry.result.rows.map((row, r) => (
                  <tr key={r} className="border-b border-n-2 last:border-b-0">
                    {row.map((cell, c) => (
                      <td key={c} className="tabular px-2.5 py-1.5 font-mono text-[12.5px] text-n-9">
                        {formatCell(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
