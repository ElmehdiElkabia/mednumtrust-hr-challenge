"use client";

import type { BusinessRole } from "@/types/contracts.generated";
import type { Copy } from "./copy";

/** A new conversation: what OSIRIS does, and questions this role can actually ask. */
export function NewConversation({ t, role, onPick }: { t: Copy; role: BusinessRole; onPick: (question: string) => void }) {
  return (
    <div className="pt-[12vh]">
      <h2 className="text-[22px] leading-tight font-semibold tracking-[-0.01em] text-n-9">{t.emptyTitle}</h2>
      <p className="mt-2 max-w-[52ch] text-[14.5px] text-n-7">{t.emptyBody}</p>
      <ul className="mt-6 flex flex-col border-t border-n-3">
        {t.suggestions[role].map((q) => (
          <li key={q} className="border-b border-n-3">
            <button
              type="button"
              onClick={() => onPick(q)}
              className="w-full py-3 text-left text-[14.5px] text-n-8 transition-colors hover:text-n-10"
            >
              {q}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A past conversation the preview cannot load yet. */
export function HistoryPending({ t }: { t: Copy }) {
  return <p className="max-w-[52ch] pt-[12vh] text-[14.5px] text-n-6">{t.historyPending}</p>;
}
