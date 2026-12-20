"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/components/workspace/use-language";
import { AppRail } from "./app-rail";
import { Composer } from "./composer";
import { COPY } from "./copy";
import { HistoryPending, NewConversation } from "./empty-states";
import { EvidencePanel } from "./evidence-panel";
import { provenanceEntries } from "./provenance";
import { TitleBar } from "./title-bar";
import { Turn } from "./turn";
import type { AssistantData, AssistantTurn, ConversationSummary, Selection } from "./types";
import { useMediaQuery } from "./use-media-query";

const NEW = "new";

const noopSubscribe = () => () => {};
function useShortcutLabel(): string {
  return useSyncExternalStore(
    noopSubscribe,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"),
    () => "⌘K",
  );
}

export function AssistantScreen({ data, initialDraft = "" }: { data: AssistantData; initialDraft?: string }) {
  const lang = useLanguage();
  const t = COPY[lang];
  const [conversations, setConversations] = useState<ConversationSummary[]>(data.conversations);
  const [activeId, setActiveId] = useState(initialDraft ? NEW : data.activeConversationId);
  const [turnsByConversation, setTurnsByConversation] = useState(data.turnsByConversation);
  // The first answer's second source is open on arrival, as in the direction's first viewport.
  const [selection, setSelection] = useState<Selection | null>(initialDraft ? null : { turnId: "t-1", entryKey: "doc-1" });
  // True once the person opens a source themselves: the rest of the thread steps back.
  const [focused, setFocused] = useState(false);
  const [seenLearned, setSeenLearned] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState(initialDraft);
  const [railOpen, setRailOpen] = useState(false);
  const [composerEl, setComposerEl] = useState<HTMLTextAreaElement | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const isWide = useMediaQuery("(min-width: 1280px)");
  const shortcut = useShortcutLabel();

  const turns: AssistantTurn[] | undefined = activeId === NEW ? [] : turnsByConversation[activeId];
  const title = activeId === NEW ? t.newConversationTitle : (conversations.find((c) => c.id === activeId)?.title ?? "");
  // Evidence always belongs to the conversation on screen.
  const selectedTurn = selection ? (turns?.find((x) => x.id === selection.turnId) ?? null) : null;
  const selectedEntry = selectedTurn ? (provenanceEntries(selectedTurn, data.documents).find((e) => e.key === selection?.entryKey) ?? null) : null;
  const roleLabel = t.roles[data.persona.role];

  useEffect(() => {
    if (initialDraft || location.hash === "#question") composerEl?.focus();
  }, [composerEl, initialDraft]);

  const startNewQuestion = useCallback(() => {
    setActiveId(NEW);
    setFocused(false);
    setRailOpen(false);
    requestAnimationFrame(() => composerEl?.focus());
  }, [composerEl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        startNewQuestion();
      } else if (e.key === "Escape" && focused) {
        setFocused(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focused, startNewQuestion]);

  const turnCount = turns?.length ?? 0;
  const lastCount = useRef(turnCount);
  useEffect(() => {
    if (turnCount > lastCount.current) {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: reduceMotion ? "auto" : "smooth" });
    }
    lastCount.current = turnCount;
  }, [turnCount, activeId]);

  const select = (turnId: string, entryKey: string) => {
    setSelection({ turnId, entryKey });
    setFocused(true);
  };

  const submit = () => {
    const question = draft.trim();
    if (!question) return;
    let target = activeId;
    if (target === NEW) {
      target = `c-${Date.now()}`;
      const conversation: ConversationSummary = { id: target, title: question.length > 60 ? `${question.slice(0, 57)}…` : question, group: "today" };
      setConversations((list) => [conversation, ...list]);
      setActiveId(target);
    }
    const turn: AssistantTurn = { id: `t-${Date.now()}`, question, response: null };
    setTurnsByConversation((all) => ({ ...all, [target]: [...(all[target] ?? []), turn] }));
    setDraft("");
  };

  const fillComposer = (question: string) => {
    setDraft(question);
    requestAnimationFrame(() => composerEl?.focus());
  };

  const rail = (
    <AppRail
      t={t}
      persona={data.persona}
      conversations={conversations}
      activeId={activeId}
      shortcut={shortcut}
      onNewQuestion={startNewQuestion}
      onSelect={(id) => {
        setActiveId(id);
        setFocused(false);
        setRailOpen(false);
      }}
    />
  );

  return (
    <div className={cn("grid h-full grid-cols-1 overflow-hidden", selectedEntry && "xl:grid-cols-[minmax(0,1fr)_min(35vw,452px)]")}>

      <section className="flex min-h-0 min-w-0 flex-col xl:border-r xl:border-n-3">
        <TitleBar t={t} title={title} onOpenNavigation={() => setRailOpen(true)} />
        <div ref={threadRef} className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
          <div className="mx-auto w-full max-w-[720px] px-4 pt-7 sm:px-10">
            {turns === undefined ? (
              <HistoryPending t={t} />
            ) : turns.length === 0 ? (
              <NewConversation t={t} role={data.persona.role} onPick={fillComposer} />
            ) : (
              turns.map((turn) => (
                <Turn
                  key={turn.id}
                  t={t}
                  turn={turn}
                  documents={data.documents}
                  roleLabel={roleLabel}
                  selectedKey={selection?.turnId === turn.id ? selection.entryKey : null}
                  dimmed={focused && selection !== null && selection.turnId !== turn.id}
                  learnedSeen={seenLearned[turn.id] ?? false}
                  onLearnedSeen={() => setSeenLearned((s) => (s[turn.id] ? s : { ...s, [turn.id]: true }))}
                  onSelect={(key) => select(turn.id, key)}
                  onFollowUp={fillComposer}
                />
              ))
            )}
          </div>
        </div>
        <Composer t={t} value={draft} onChange={setDraft} onSubmit={submit} onElement={setComposerEl} />
      </section>

      {isWide && selectedEntry ? (
        <aside aria-label={t.evidence} className="hidden min-h-0 xl:block">
          <EvidencePanel t={t} lang={lang} turn={selectedTurn} entry={selectedEntry} documents={data.documents} chunkLabels={data.chunkLabels} />
        </aside>
      ) : (
        <Sheet open={!isWide && focused && selectedEntry !== null} onOpenChange={(open) => !open && setFocused(false)}>
          <SheetContent side="right" closeLabel={t.close} aria-describedby={undefined}>
            <EvidencePanel t={t} lang={lang} turn={selectedTurn} entry={selectedEntry} documents={data.documents} chunkLabels={data.chunkLabels} inSheet />
          </SheetContent>
        </Sheet>
      )}

      <Sheet open={railOpen} onOpenChange={setRailOpen}>
        <SheetContent side="left" closeLabel={t.close} aria-describedby={undefined}>
          <SheetTitle className="sr-only">{t.conversations}</SheetTitle>
          <SheetDescription className="sr-only">{t.scope[data.persona.role]}</SheetDescription>
          {rail}
        </SheetContent>
      </Sheet>
    </div>
  );
}
