"use client";

import {
  LoaderCircle,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { COPY } from "@/components/assistant/copy";
import type { Lang } from "@/components/assistant/types";
import { useMediaQuery } from "@/components/assistant/use-media-query";
import { currentUser, logout, type DemoUser } from "@/components/auth/auth-client";
import { AUTH_COPY } from "@/components/auth/copy";
import { Brand } from "@/components/brand";
import { LanguageSwitch, ThemeMenu, ThemeSwitch } from "@/components/preferences";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { WORKSPACE_COPY } from "./copy";
import { localHref, navigation } from "./navigation";
import { ProfileAvatar, ProfileDetails } from "./profile";
import { useLanguage } from "./use-language";

function changeLanguage(lang: Lang) {
  const url = new URL(window.location.href);
  if (lang === "en") url.searchParams.set("lang", lang);
  else url.searchParams.delete("lang");
  window.history.replaceState(null, "", url);
}

function Hint({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function Profile({ user, children }: { user: DemoUser; children: ReactElement }) {
  const lang = useLanguage();
  return (
    <Dialog>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent closeLabel={COPY[lang].close}>
        <DialogTitle className="flex items-center gap-3">
          <ProfileAvatar user={user} />
          {user.first_name} {user.last_name}
        </DialogTitle>
        <DialogDescription>{COPY[lang].scope[user.role]}</DialogDescription>
        <ProfileDetails user={user} lang={lang} />
      </DialogContent>
    </Dialog>
  );
}

function Sidebar({
  user,
  compact = false,
  onNavigate,
}: {
  user: DemoUser;
  compact?: boolean;
  onNavigate?: () => void;
}) {
  const path = usePathname();
  const lang = useLanguage();
  const t = WORKSPACE_COPY[lang];
  const auth = AUTH_COPY[lang];
  const nav = navigation(user.role, lang);
  const params = useSearchParams();
  const panel = params.get("panel");
  const active = nav.items.find((item) => item.href === path + "?panel=" + panel)?.href ?? path;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setBusy(true);
    setFailed(false);
    if (await logout()) {
      window.location.replace(localHref("/login", lang));
      return;
    }
    setBusy(false);
    setFailed(true);
  }

  const row = cn(
    "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left transition-colors hover:bg-white/7 hover:text-white focus-visible:outline-mint aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:stroke-[1.75]",
    compact && "justify-center px-0",
  );
  const label = compact ? "sr-only" : "";
  const heading = compact
    ? "sr-only"
    : "mb-3 px-3 text-label font-semibold tracking-[0.12em] text-wall-ink-3 uppercase";

  function item(link: (typeof nav.common)[number]) {
    const Icon = link.icon;
    const week = params.get("week");
    const href = user.role === "manager" && week && link.href.startsWith("/overview?panel=")
      ? link.href + "&week=" + encodeURIComponent(week) : link.href;
    const anchor = (
      <Link
        href={localHref(href, lang)}
        prefetch={false}
        key={link.href}
        onClick={onNavigate}
        aria-current={active === link.href ? "page" : undefined}
        className={row}
      >
        <Icon aria-hidden />
        <span className={label}>{link[lang]}</span>
      </Link>
    );
    return compact ? (
      <Hint label={link[lang]} key={link.href}>
        {anchor}
      </Hint>
    ) : (
      anchor
    );
  }

  return (
    <nav
      aria-label={t.menu}
      className={cn(
        "flex h-full flex-col overflow-y-auto bg-sidebar px-3.5 pt-6 pb-4 text-sidebar-foreground [scrollbar-color:var(--color-wall-line)_transparent]",
        compact && "px-3",
      )}
    >
      <div className={cn("mb-10 flex pl-2.5", compact && "justify-center pl-0")}>
        {compact ? <Image src="/osiris.svg" width={44} height={44} alt="OSIRIS" /> : <Brand />}
      </div>
      <h2 className={heading}>{t.workspace}</h2>
      {nav.common.map(item)}
      <div className="mt-6 border-t border-sidebar-border pt-6">
        <h2 className={heading}>{nav.title}</h2>
        {nav.items.map(item)}
        <Profile user={user}>
          <button type="button" className={row} title={compact ? t.profile : undefined}>
            <ShieldCheck aria-hidden />
            <span className={label}>{t.profile}</span>
          </button>
        </Profile>
      </div>
      <div className="mt-auto pt-8">
        <Dialog>
          <DialogTrigger asChild>
            <button className={row} type="button" title={compact ? t.settings : undefined}>
              <Settings2 aria-hidden />
              <span className={label}>{t.settings}</span>
            </button>
          </DialogTrigger>
          <DialogContent closeLabel={COPY[lang].close}>
            <DialogTitle>{t.settings}</DialogTitle>
            <DialogDescription>{t.preferences}</DialogDescription>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {auth.languageLabel}
              <LanguageSwitch t={auth} lang={lang} onLang={changeLanguage} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {auth.themeLabel}
              <ThemeSwitch t={auth} />
            </div>
          </DialogContent>
        </Dialog>
        <button
          type="button"
          className={row}
          disabled={busy}
          aria-busy={busy}
          onClick={signOut}
          title={compact ? t.logout : undefined}
        >
          {busy ? <LoaderCircle aria-hidden className="animate-spin" /> : <LogOut aria-hidden />}
          <span className={label}>{busy ? t.signingOut : t.logout}</span>
        </button>
        {failed && (
          <p
            role="alert"
            className="fixed right-4 bottom-4 z-50 max-w-[90vw] rounded-lg bg-alert-wash p-4 text-alert shadow-floating"
          >
            {t.logoutFailed}
          </p>
        )}
        <div className="mt-3 border-t border-sidebar-border pt-4">
          <div className={cn("flex items-center gap-3 px-1", compact && "justify-center px-0")}>
            <ProfileAvatar user={user} />
            <div className={compact ? "sr-only" : "min-w-0"}>
              <p className="truncate text-ui font-medium text-white">
                {user.first_name} {user.last_name}
              </p>
              <p className="truncate text-meta text-wall-ink-3">{auth.roles[user.role]}</p>
            </div>
          </div>
        </div>
      </div>
    </nav>
  );
}

// Refetch on returning from another tab or a cached history entry. A signed-out
// or switched persona must not inherit the previous workspace's client state.
function useSessionCheck(user: DemoUser, expiresAt: number) {
  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      if (document.hidden) return;
      const next = await currentUser(fetch, controller.signal);
      if (!controller.signal.aborted && (next?.employee_id !== user.employee_id || next.role !== user.role)) {
        window.location.reload();
      }
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };
    const timer = window.setTimeout(check, Math.max(0, expiresAt - Date.now()));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", restore);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", restore);
    };
  }, [user, expiresAt]);
}

function MobileMenu({ user }: { user: DemoUser }) {
  const [drawer, setDrawer] = useState(false);
  const lang = useLanguage();
  const t = WORKSPACE_COPY[lang];
  return (
    <Sheet open={drawer} onOpenChange={setDrawer}>
      <SheetTrigger asChild>
        <Button id="workspace-menu" variant="ghost" size="icon" aria-label={t.menu} className="size-10 lg:hidden">
          <Menu className="size-5" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" closeLabel={COPY[lang].close} aria-describedby={undefined}>
        <SheetTitle className="sr-only">{t.menu}</SheetTitle>
        <Sidebar user={user} onNavigate={() => setDrawer(false)} />
      </SheetContent>
    </Sheet>
  );
}

export function Workspace({ user, expiresAt, children }: { user: DemoUser; expiresAt: number; children: ReactNode }) {
  const path = usePathname();
  const lang = useLanguage();
  const t = WORKSPACE_COPY[lang];
  const auth = AUTH_COPY[lang];
  const nav = navigation(user.role, lang);
  const page = [...nav.common, ...nav.items].find((link) => link.href === path);
  const otherLang = lang === "fr" ? "en" : "fr";
  const [compact, setCompact] = useState(false);
  const desktop = useMediaQuery("(min-width: 1024px)", false);
  useSessionCheck(user, expiresAt);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  return (
    <div className="flex h-dvh overflow-hidden bg-background" lang={lang}>
      <a
        className="sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:not-sr-only focus:rounded-lg focus:bg-card focus:p-3"
        href="#workspace-content"
      >
        {t.skip}
      </a>
      <aside
        id="workspace-navigation"
        className={cn(
          "hidden shrink-0 overflow-hidden transition-[width] duration-200 ease-out lg:block",
          compact ? "w-[72px]" : "w-56",
        )}
      >
        <Sidebar user={user} compact={compact} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-1 border-b border-border bg-card px-2 sm:h-[72px] sm:gap-3 sm:px-6 xl:px-9">
          {!desktop && <MobileMenu user={user} />}
          <Hint label={compact ? t.expand : t.collapse}>
            <Button
              size="icon"
              variant="ghost"
              className="hidden size-10 lg:inline-flex"
              onClick={() => setCompact(!compact)}
              aria-label={compact ? t.expand : t.collapse}
              aria-controls="workspace-navigation"
              aria-expanded={!compact}
            >
              {compact ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
            </Button>
          </Hint>
          <span className="min-w-0 flex-1 truncate text-ui font-semibold sm:text-[15px]">
            {path === "/overview" && lang === "fr" ? (
              <>
                <span className="min-[420px]:hidden">Aperçu</span>
                <span className="hidden min-[420px]:inline">{page?.[lang]}</span>
              </>
            ) : (
              page?.[lang]
            )}
          </span>
          <div className="hidden min-[390px]:block">
            <LanguageSwitch t={auth} lang={lang} onLang={changeLanguage} />
          </div>
          <Button
            className="size-10 uppercase min-[390px]:hidden"
            variant="ghost"
            size="icon"
            aria-label={auth.languages[otherLang]}
            onClick={() => changeLanguage(otherLang)}
          >
            {otherLang}
          </Button>
          <ThemeMenu t={auth} tone="workspace" />
          <Button variant="primary" size="lg" asChild className="size-11 px-0 sm:w-auto sm:px-4">
            <Link
              href={localHref("/assistant", lang) + "#question"}
              aria-label={t.ask}
              prefetch={false}
              onClick={(event) => {
                if (path !== "/assistant") return;
                event.preventDefault();
                document.getElementById("question")?.focus();
              }}
            >
              <Sparkles aria-hidden className="size-[17px]" />
              <span className="hidden sm:inline">{t.ask}</span>
            </Link>
          </Button>
          <Profile user={user}>
            <button
              type="button"
              className="ml-1 flex size-11 items-center justify-center rounded-full sm:ml-2"
              aria-label={t.profile + " · " + user.first_name + " " + user.last_name}
            >
              <ProfileAvatar user={user} />
            </button>
          </Profile>
        </header>
        <main id="workspace-content" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
