"use client";

import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Copy } from "./copy";

interface TitleBarProps {
  t: Copy;
  title: string;
  onOpenNavigation: () => void;
}

export function TitleBar({ t, title, onOpenNavigation }: TitleBarProps) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-n-2 bg-card px-4 sm:px-8">
      <Button variant="ghost" size="icon" className="-ml-1 size-10" aria-label={t.conversations} aria-haspopup="dialog" onClick={onOpenNavigation}>
        <History className="size-4.5" strokeWidth={1.75} />
      </Button>
      <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</h1>
      <span className="shrink-0 rounded-sm border border-n-3 px-2 py-0.5 text-label font-medium text-n-6">
        <span className="md:hidden">{t.previewShort}</span>
        <span className="hidden md:inline">{t.preview}</span>
      </span>
    </header>
  );
}
