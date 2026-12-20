"use client";

import { Menu } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { Button } from "@/components/ui/button";
import type { Copy } from "./copy";
import type { Lang } from "./types";

interface TitleBarProps {
  t: Copy;
  title: string;
  lang: Lang;
  onLang: (lang: Lang) => void;
  onOpenNavigation: () => void;
}

export function TitleBar({ t, title, lang, onLang, onOpenNavigation }: TitleBarProps) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-n-2 px-4 sm:px-8">
      <Button variant="ghost" size="icon" className="-ml-1 lg:hidden" aria-label={t.openNavigation} onClick={onOpenNavigation}>
        <Menu className="size-4.5" strokeWidth={1.75} />
      </Button>
      <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</h1>
      <span className="shrink-0 rounded-sm border border-n-3 px-2 py-0.5 text-label font-medium text-n-6">
        <span className="md:hidden">{t.previewShort}</span>
        <span className="hidden md:inline">{t.preview}</span>
      </span>
      <span className="hidden text-meta text-n-6 sm:inline">{t.descriptor}</span>
      <ToggleGroup.Root
        type="single"
        value={lang}
        onValueChange={(v) => v && onLang(v as Lang)}
        aria-label={t.languageLabel}
        className="flex rounded-md border border-n-3 p-0.5"
      >
        {(["fr", "en"] as const).map((l) => (
          <ToggleGroup.Item
            key={l}
            value={l}
            aria-label={l === "fr" ? "Français" : "English"}
            className="h-6 rounded-sm px-2 text-label font-semibold tracking-wider text-n-6 uppercase transition-colors hover:text-n-9 data-[state=on]:bg-n-9 data-[state=on]:text-n-0"
          >
            {l}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </header>
  );
}
