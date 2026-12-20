"use client";

import { CalendarDays, ChevronRight, Sparkles } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { localHref } from "./navigation";
import { useLanguage } from "./use-language";
import { WORKSPACE_COPY } from "./copy";

export function DashboardHeader({title,subtitle,date}:{title:string;subtitle:string;date:string}){
  const lang = useLanguage();
  const displayDate = new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", {
    weekday:"short",day:"numeric",month:"short",year:"numeric",timeZone:"UTC"
  }).format(new Date(date));
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3 @min-[660px]:mb-6">
      <div>
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-[34px]">{title}</h1>
        <p className="mt-1.5 text-sm text-pretty text-muted-foreground sm:mt-2 sm:text-[15px]">{subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5 text-ui text-muted-foreground">
        <time dateTime={date} className="flex items-center gap-2">
          <CalendarDays className="size-4" aria-hidden />
          <span className="first-letter:uppercase">{displayDate}</span>
        </time>
        <span className="border-l border-n-4 pl-2.5 text-meta font-medium">{WORKSPACE_COPY[lang].demoData}</span>
      </div>
    </header>
  );
}

export function DashboardAsk({topic,week,children}:{topic:string;week?:string;children:ReactNode}){
  const lang=useLanguage();
  const params=new URLSearchParams({topic});
  if(week)params.set("week",week);
  return (
    <Link prefetch={false} href={localHref("/assistant?"+params,lang)}
      className="group flex min-h-14 items-center gap-3 rounded-2xl border border-primary/15 bg-accent/65 px-4 py-3 font-medium text-accent-foreground transition-colors hover:border-primary/40 hover:bg-accent focus-visible:bg-accent sm:px-5">
      <Sparkles aria-hidden className="size-[18px] shrink-0" />
      <span className="text-pretty"><span className="sr-only">{WORKSPACE_COPY[lang].ask} · </span>{children}</span>
      <ChevronRight aria-hidden className="ml-auto size-4 shrink-0 transition-transform group-hover:translate-x-0.5 group-focus-visible:translate-x-0.5" />
    </Link>
  );
}

// Return focus to the rail link that opened the panel. Panel links on phones
// disappear with the menu, so focus its trigger instead.
export function focusDashboardNavigation(panel?: string | null) {
  const rail = document.getElementById("workspace-navigation");
  const visible = rail && rail.offsetParent !== null ? rail : null;
  const link = panel ? visible?.querySelector<HTMLElement>(`a[href*="panel=${CSS.escape(panel)}"]`) : null;
  const menu = document.getElementById("workspace-menu");
  const active = visible?.querySelector<HTMLElement>('a[aria-current="page"]');
  (link ?? (visible ? active : menu) ?? document.getElementById("workspace-content"))?.focus();
}
