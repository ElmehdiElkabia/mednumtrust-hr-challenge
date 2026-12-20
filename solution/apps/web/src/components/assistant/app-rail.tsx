"use client";

import { SquarePen } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Copy } from "./copy";
import type { ConversationSummary, Persona } from "./types";

interface AppRailProps {
  t: Copy;
  persona: Persona;
  conversations: ConversationSummary[];
  activeId: string;
  onSelect: (id: string) => void;
  onNewQuestion: () => void;
  shortcut: string;
}

/** The gallery wall: product identity, conversations, and who is signed in with what scope. */
export function AppRail({ t, persona, conversations, activeId, onSelect, onNewQuestion, shortcut }: AppRailProps) {
  const groups = (["today", "week"] as const).map((g) => ({ g, items: conversations.filter((c) => c.group === g) }));
  return (
    <nav aria-label={t.conversations} className="flex h-full min-h-0 flex-col bg-wall px-4 pt-5 pb-4 text-wall-ink-2">
      <div className="flex items-baseline gap-2 px-1.5 pb-6">
        <span className="text-[19px] leading-none font-bold tracking-[0.16em] text-wall-ink">OSIRIS</span>
        <span className="text-label text-wall-ink-3">{t.endorsement}</span>
      </div>

      <button
        type="button"
        onClick={onNewQuestion}
        className="flex h-9 items-center justify-between rounded-md border border-wall-line px-3 text-ui font-medium text-wall-ink transition-colors hover:border-wall-ink-3 hover:bg-wall-raised focus-visible:outline-wall-ink"
      >
        <span className="flex items-center gap-2">
          <SquarePen className="size-4" strokeWidth={1.75} aria-hidden />
          {t.newQuestion}
        </span>
        <kbd className="font-mono text-label text-wall-ink-3">{shortcut}</kbd>
      </button>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto [scrollbar-color:var(--color-wall-line)_transparent]">
        {groups.map(({ g, items }) =>
          items.length === 0 ? null : (
            <section key={g} aria-label={t.groups[g]}>
              <h2 className="mt-6 mb-1.5 px-1.5 text-label font-semibold tracking-[0.12em] text-wall-ink-3 uppercase">{t.groups[g]}</h2>
              <ul className="flex flex-col gap-px">
                {items.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(c.id)}
                      aria-current={c.id === activeId ? "page" : undefined}
                      className={cn(
                        "block w-full truncate rounded-md px-2.5 py-2 text-left text-ui transition-colors focus-visible:outline-wall-ink",
                        c.id === activeId ? "bg-wall-raised font-medium text-wall-ink" : "hover:bg-wall-raised/60 hover:text-wall-ink",
                      )}
                    >
                      {c.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ),
        )}
      </div>

      <div className="mt-4 border-t border-wall-line px-1.5 pt-4">
        <div className="flex items-center gap-2.5">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-wall-ink text-ui font-bold text-wall">
            {persona.initials}
          </span>
          <p className="min-w-0 leading-tight">
            <span className="block truncate text-ui font-semibold text-wall-ink">{persona.name}</span>
            <span className="block truncate text-meta text-wall-ink-3">
              {t.roles[persona.role]} · {persona.site}
            </span>
          </p>
        </div>
        <p className="mt-3 text-meta text-wall-ink-3">{t.scope[persona.role]}</p>
      </div>
    </nav>
  );
}
