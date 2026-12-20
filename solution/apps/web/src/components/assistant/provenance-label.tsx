"use client";

import { CircleHelp, CloudOff, LoaderCircle, RotateCcw, ShieldAlert } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Copy } from "./copy";
import type { LearnedKnowledge, ProvenanceEntry, SetAsideDocument, TurnError, TurnStatus } from "./types";

const fileName = (sourceId: string) => sourceId.split("/").pop() ?? sourceId;

/** A white wall label hung from its answer by a hairline leader. Every state uses the same object. */
function Label({ header, aside, children }: { header: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="relative mt-3.5 ml-4 max-w-[440px] border border-n-3 bg-card px-4 pt-3 pb-2.5 before:absolute before:top-[18px] before:-left-4 before:w-4 before:border-t before:border-n-3 before:content-[''] sm:ml-6 sm:before:-left-6 sm:before:w-6">
      <div className="mb-1.5 flex items-center justify-between gap-3 text-label font-semibold tracking-[0.14em] text-n-6 uppercase">
        <span className="flex items-center gap-1.5">{header}</span>
        {aside ? <span className="tracking-[0.08em]">{aside}</span> : null}
      </div>
      {children}
    </div>
  );
}

function LearnedCredit({ t, learned, seen, onSeen }: { t: Copy; learned: LearnedKnowledge; seen: boolean; onSeen: () => void }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (seen || !ref.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) timer = setTimeout(onSeen, 1600);
        else if (timer) clearTimeout(timer);
      },
      { threshold: 0.9 },
    );
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [seen, onSeen]);

  return (
    <p ref={ref} className="mt-2 flex items-start gap-2 rounded-sm bg-brass-wash px-2.5 py-2 text-meta text-brass-ink">
      <span aria-hidden className="mt-[5px] size-1.5 shrink-0 rounded-full bg-brass" />
      <span className="flex-1">
        <span className="font-semibold">{t.learned[learned.origin]}</span>
        {t.learnedSeparator}
        {learned.text}
      </span>
      <span
        className={cn(
          "shrink-0 rounded-sm border border-brass/50 px-1.5 text-label font-semibold tracking-wide uppercase transition-opacity duration-700",
          seen ? "opacity-0" : "opacity-100",
        )}
        aria-hidden={seen}
      >
        {t.learnedNew}
      </span>
    </p>
  );
}

interface ProvenanceLabelProps {
  t: Copy;
  status: TurnStatus;
  roleLabel: string;
  entries: ProvenanceEntry[];
  setAside: SetAsideDocument[];
  learned?: LearnedKnowledge;
  learnedSeen: boolean;
  onLearnedSeen: () => void;
  followUps?: string[];
  selectedKey: string | null;
  onSelect: (entryKey: string) => void;
  onFollowUp: (question: string) => void;
  /** Why no answer came back, when status is "unavailable". */
  error?: TurnError;
  /** Puts the question back in the composer after a failure. */
  onRetry?: () => void;
}

export function ProvenanceLabel(props: ProvenanceLabelProps) {
  const { t, status, entries, setAside, selectedKey, onSelect } = props;

  if (status === "pending") {
    return (
      <Label header={<><LoaderCircle className="size-3.5 motion-safe:animate-spin" strokeWidth={2} aria-hidden />{t.pendingTitle}</>}>
        <p className="pb-1 text-ui text-n-7">{t.pendingBody}</p>
      </Label>
    );
  }

  if (status === "unavailable") {
    return (
      <Label header={<><CloudOff className="size-3.5 text-caution" strokeWidth={2} aria-hidden />{t.unavailableTitle}</>}>
        <p role="alert" className="pb-1 text-ui text-n-7">{t.errors[props.error ?? "unavailable"]}</p>
        {props.onRetry && props.error !== "signed_out" ? (
          <Button variant="quiet" size="inline" className="-ml-1 mb-1" onClick={props.onRetry}>
            <RotateCcw className="size-3.5" strokeWidth={1.75} aria-hidden />
            {t.retry}
          </Button>
        ) : null}
      </Label>
    );
  }

  if (status === "refused" || status === "clarification") {
    const refused = status === "refused";
    const Icon = refused ? ShieldAlert : CircleHelp;
    return (
      <Label header={<><Icon className="size-3.5 text-n-7" strokeWidth={2} aria-hidden />{refused ? t.refusedTitle : t.clarifyTitle}</>}>
        <p className="text-ui text-n-7">{refused ? t.refusedBody(props.roleLabel) : t.clarifyBody}</p>
        {props.followUps?.length ? (
          <div className="mt-2 mb-1 flex flex-wrap gap-1.5">
            {props.followUps.map((q) => (
              <Button key={q} size="sm" className="h-auto min-h-8 py-1 text-left whitespace-normal" onClick={() => props.onFollowUp(q)}>
                {q}
              </Button>
            ))}
          </div>
        ) : null}
      </Label>
    );
  }

  const docs = entries.filter((e) => e.kind === "document").length;
  const hasSql = entries.some((e) => e.kind === "sql");
  const aside = [docs ? t.sourceCount(docs) : null, hasSql ? t.hrDatabase : null].filter(Boolean).join(" · ");

  return (
    <Label header={t.provenance} aside={aside}>
      <ul>
        {entries.map((e) => {
          const selected = e.key === selectedKey;
          const isDocument = e.kind === "document";
          // Cartel form: the work's title in italic with its locator, then section and version on one line.
          const title = isDocument ? (e.meta?.title ?? fileName(e.source.source_id)) : t.sqlEntry;
          const detail = isDocument ? e.source.locator : e.result ? t.rowCount(e.result.rows.length) : null;
          const meta = isDocument
            ? [
                e.source.locator ? e.meta?.passages?.[e.source.locator]?.heading : null,
                e.meta ? t.versionState(e.meta.version, e.meta.status === "in_force") : null,
              ]
            : [t.hrDatabase, t.sqlScope];
          return (
            <li key={e.key} className="border-t border-n-2 first:border-t-0">
              <button
                type="button"
                onClick={() => onSelect(e.key)}
                aria-pressed={selected}
                className={cn(
                  "-mx-4 grid w-[calc(100%+2rem)] grid-cols-[22px_1fr] gap-x-2 px-4 py-1.5 text-left transition-colors",
                  selected ? "bg-proof-tint" : "hover:bg-n-1",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 grid h-[18px] min-w-[18px] place-items-center self-start rounded-sm font-mono text-[11px] font-semibold",
                    selected ? "bg-proof-ink text-n-0" : "text-proof-ink",
                  )}
                >
                  {e.n}
                </span>
                <span className="min-w-0">
                  <span className={isDocument ? "font-serif text-[14.5px] font-medium text-n-9 italic" : "text-[13.5px] font-semibold text-n-9"}>
                    {title}
                  </span>
                  {detail ? <span className="text-meta text-n-6"> · {detail}</span> : null}
                  <span className="block text-meta text-n-6">{meta.filter(Boolean).join(" · ")}</span>
                </span>
              </button>
            </li>
          );
        })}
        {setAside.map((s) => (
          <li key={s.sourceId} className="grid grid-cols-[22px_1fr] gap-x-2 border-t border-n-2 py-1.5">
            <span aria-hidden className="pt-0.5 font-mono text-[11px] text-n-5">–</span>
            <span className="min-w-0">
              <span className="font-serif text-[14.5px] text-n-6 italic line-through decoration-n-5">
                {s.meta.title} v{s.meta.version}
              </span>
              <span className="block text-meta text-n-6">{t.setAside(s.replacedBy?.version)}</span>
            </span>
          </li>
        ))}
      </ul>
      {props.learned ? <LearnedCredit t={t} learned={props.learned} seen={props.learnedSeen} onSeen={props.onLearnedSeen} /> : null}
    </Label>
  );
}
