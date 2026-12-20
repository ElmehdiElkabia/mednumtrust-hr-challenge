"use client";

import { cn } from "@/lib/utils";
import type { Copy } from "./copy";
import { FeedbackBar } from "./feedback-bar";
import { answerParts, provenanceEntries, setAsideDocuments, turnStatus } from "./provenance";
import { ProvenanceLabel } from "./provenance-label";
import type { AssistantTurn, DocumentMeta, ProvenanceEntry } from "./types";

interface TurnProps {
  t: Copy;
  /** The conversation's session_id, needed to send feedback on this answer. */
  sessionId: string;
  turn: AssistantTurn;
  documents: Record<string, DocumentMeta>;
  roleLabel: string;
  selectedKey: string | null;
  dimmed: boolean;
  learnedSeen: boolean;
  onLearnedSeen: () => void;
  onSelect: (entryKey: string) => void;
  onFollowUp: (question: string) => void;
}

function entryTitle(e: ProvenanceEntry, t: Copy): string {
  if (e.kind === "sql") return t.sqlEntry;
  return e.meta?.title ?? e.source.source_id;
}

/** One question and its answer, with the answer's provenance label and feedback. */
export function Turn({ t, sessionId, turn, documents, roleLabel, selectedKey, dimmed, learnedSeen, onLearnedSeen, onSelect, onFollowUp }: TurnProps) {
  const status = turnStatus(turn);
  const entries = provenanceEntries(turn, documents);
  const answer = turn.response?.answer ?? "";

  return (
    <article aria-busy={status === "pending"} className={cn("transition-opacity duration-300 ease-out", dimmed && "opacity-70")}>
      <div className="mb-4 flex justify-end">
        <p className="max-w-[min(520px,85%)] rounded-[10px] rounded-br-[2px] bg-n-2 px-3.5 py-2.5 text-[14.5px] text-n-9">{turn.question}</p>
      </div>

      <div className="mb-8">
        {answer ? (
          <p className="max-w-[65ch] text-answer text-n-9">
            {answerParts(answer).map((part, i) => {
              if (part.kind === "text") return <span key={i}>{part.text}</span>;
              const entry = entries[part.n - 1];
              if (!entry) return null;
              const selected = entry.key === selectedKey;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSelect(entry.key)}
                  aria-pressed={selected}
                  aria-label={t.citationLabel(part.n, entryTitle(entry, t))}
                  className={cn(
                    "mx-0.5 inline-grid h-[18px] min-w-[18px] translate-y-[-2px] place-items-center rounded-sm px-1 align-middle font-mono text-[11px] leading-none font-semibold transition-colors",
                    selected ? "bg-proof-ink text-n-0" : "bg-proof-wash text-proof-ink hover:bg-proof hover:text-n-0",
                  )}
                >
                  {part.n}
                </button>
              );
            })}
          </p>
        ) : null}

        <ProvenanceLabel
          t={t}
          status={status}
          roleLabel={roleLabel}
          entries={entries}
          setAside={setAsideDocuments(turn, documents)}
          learned={turn.learned}
          learnedSeen={learnedSeen}
          onLearnedSeen={onLearnedSeen}
          followUps={turn.followUps}
          selectedKey={selectedKey}
          onSelect={onSelect}
          onFollowUp={onFollowUp}
          error={turn.error}
          onRetry={() => onFollowUp(turn.question)}
        />

        {turn.response ? <FeedbackBar t={t} sessionId={sessionId} messageId={turn.response.message_id} /> : null}
      </div>
    </article>
  );
}
