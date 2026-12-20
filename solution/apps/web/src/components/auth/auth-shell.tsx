"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Lang } from "@/components/assistant/types";
import { Brand } from "@/components/brand";
import { LanguageSwitch, ThemeMenu, ThemeSwitch } from "@/components/preferences";
import type { AuthCopy } from "./copy";
import { OrbitIllustration } from "./orbit-illustration";

/** Language from ?lang=, kept in the URL so links and reloads keep it. */
export function useAuthLang(initial: Lang): [Lang, (next: Lang) => void] {
  const [lang, setLang] = useState<Lang>(initial);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const change = (next: Lang) => {
    setLang(next);
    const url = new URL(window.location.href);
    if (next === "fr") url.searchParams.delete("lang");
    else url.searchParams.set("lang", next);
    window.history.replaceState(null, "", url);
  };
  return [lang, change];
}

/** Same-language link to the other auth page. */
export const authHref = (path: "/login" | "/register", lang: Lang) => (lang === "en" ? `${path}?lang=en` : path);

/**
 * Two-column sign-in frame: the navy brand wall with the source map on the
 * left, the workspace on the right. On phones the wall becomes a header band.
 */
export function AuthShell({ t, lang, onLang, children }: { t: AuthCopy; lang: Lang; onLang: (l: Lang) => void; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-card lg:grid lg:grid-cols-[minmax(480px,46%)_minmax(0,1fr)]">
      <aside className="relative flex flex-col bg-wall text-wall-ink lg:sticky lg:top-0 lg:h-dvh lg:overflow-hidden">
        <div className="flex items-start justify-between gap-1 px-2 min-[360px]:px-5 pt-5 sm:px-8 sm:pt-7 lg:px-12 lg:pt-11">
          <Brand />
          <div className="flex items-center gap-2 lg:hidden">
            <LanguageSwitch t={t} lang={lang} onLang={onLang} tone="wall" />
            <ThemeMenu t={t} />
          </div>
        </div>
        <div className="hidden min-h-0 flex-1 items-center justify-center px-8 py-4 lg:flex xl:px-12">
          <OrbitIllustration lang={lang} label={t.orbitLabel} className="h-full max-h-[540px] w-full max-w-[600px]" />
        </div>
        <div className="px-5 pt-4 pb-5 sm:px-8 sm:pb-6 lg:px-12 lg:pt-0 lg:pb-11">
          <p className="text-base sm:max-w-[22ch] leading-snug font-semibold text-balance sm:text-[28px] sm:leading-tight lg:max-w-[18ch] lg:text-[34px]">{t.brandMessage}</p>
          <p className="mt-3 hidden max-w-[48ch] text-[15px] leading-relaxed text-wall-ink-2 lg:block">{t.brandBody}</p>
          <p className="mt-6 hidden text-meta text-wall-ink-3 lg:block">{t.brandFootnote}</p>
        </div>
      </aside>

      <main className="flex min-h-dvh flex-col max-lg:min-h-0">
        <div className="hidden items-center justify-end gap-2 px-8 pt-6 lg:flex">
          <LanguageSwitch t={t} lang={lang} onLang={onLang} />
          <ThemeSwitch t={t} />
        </div>
        <div className="flex flex-1 justify-center px-4 pt-6 pb-8 sm:px-8 sm:pt-8 lg:items-center lg:pt-5">
          <div className="w-full max-w-[432px] animate-in fade-in-0 slide-in-from-bottom-2 duration-500 ease-out">{children}</div>
        </div>
      </main>
    </div>
  );
}
