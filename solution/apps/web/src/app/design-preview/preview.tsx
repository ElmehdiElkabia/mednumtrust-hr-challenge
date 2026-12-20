"use client";

import {
  BookOpen,
  ChevronRight,
  CircleDashed,
  CodeXml,
  Layers,
  LayoutGrid,
  Menu,
  Monitor,
  Moon,
  MousePointer2,
  Orbit,
  Palette,
  Shapes,
  Sun,
  TextCursorInput,
  Type,
  Users,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useState, useSyncExternalStore } from "react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { Samples } from "./samples";

const groups = [
  [
    "Fondations",
    [
      ["ensemble", "Vue d’ensemble", LayoutGrid],
      ["identite", "Identité visuelle", Orbit],
      ["couleurs", "Couleurs", Palette],
      ["typographie", "Typographie", Type],
      ["icones", "Icônes", Shapes],
    ],
  ],
  [
    "Composants",
    [
      ["boutons", "Boutons", MousePointer2],
      ["champs", "Champs de saisie", TextCursorInput],
      ["badges", "Badges et avatars", Users],
      ["menus", "Menus et dialogues", Layers],
      ["etats", "États", CircleDashed],
    ],
  ],
] as const;

function subscribe(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const current = useSyncExternalStore(
    subscribe,
    () => location.hash.slice(1) || "ensemble",
    () => "ensemble",
  );
  return (
    <nav
      aria-label="Sections"
      className="flex h-full flex-col overflow-y-auto bg-sidebar px-3.5 pt-6 pb-14 text-sidebar-foreground [scrollbar-color:var(--color-wall-line)_transparent]"
    >
      <div className="mb-4 pl-2.5">
        <Brand />
      </div>
      {groups.map(([label, links]) => (
        <div key={label} className="border-sidebar-border py-5 [&+div]:border-t">
          <h2 className="mb-3 px-3.5 text-label font-semibold tracking-[0.12em] text-wall-ink-3 uppercase">{label}</h2>
          {links.map(([id, title, Icon]) => (
            <a
              key={id}
              href={"#" + id}
              onClick={onNavigate}
              aria-current={current === id ? "location" : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg px-3.5 transition-colors focus-visible:outline-mint",
                current === id
                  ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                  : "hover:bg-white/5 hover:text-white",
              )}
            >
              <Icon aria-hidden className="size-[17px]" strokeWidth={1.75} />
              {title}
            </a>
          ))}
        </div>
      ))}
      <div className="mt-auto flex items-center gap-3 border-t border-sidebar-border px-3 pt-5 pb-1 text-ui text-wall-ink-2">
        <CodeXml className="size-4" aria-hidden />
        Développement
        <span className="ml-auto size-1.5 rounded-full bg-mint" />
      </div>
    </nav>
  );
}

const modes = [
  ["light", "Clair", Sun],
  ["dark", "Sombre", Moon],
  ["system", "Système", Monitor],
] as const;

const subscribeToMount = () => () => {};

function Appearance() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeToMount,
    () => true,
    () => false,
  );
  return (
    <div className="flex items-center gap-3" role="group" aria-label="Apparence">
      <span className="hidden text-ui font-medium text-muted-foreground md:inline">Apparence</span>
      <div className="flex rounded-xl bg-muted p-1">
        {modes.map(([mode, name, Icon]) => (
          <button
            key={mode}
            type="button"
            onClick={() => setTheme(mode)}
            aria-label={name}
            aria-pressed={(mounted ? theme : "light") === mode}
            className="flex h-9 items-center justify-center gap-2 rounded-md px-2.5 text-ui font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm sm:px-3.5"
          >
            <Icon aria-hidden className="size-4" />
            <span className="hidden sm:inline">{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Guide() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="primary" size="lg" className="px-3 sm:px-4">
          <BookOpen />
          Guide<span className="-ml-1 hidden sm:inline">d’utilisation</span>
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel="Fermer le guide">
        <DialogTitle>Guide d’utilisation</DialogTitle>
        <DialogDescription>
          Cette page permet de tester les composants OSIRIS sans utiliser de données RH.
        </DialogDescription>
        <ul className="list-disc space-y-3 pl-5 leading-relaxed marker:text-primary">
          <li>Changez de thème dans la barre supérieure. Ce choix reste enregistré dans ce navigateur.</li>
          <li>Sélectionnez une couleur ou une icône pour copier sa référence.</li>
          <li>Parcourez les commandes avec Tab et fermez les menus et les fenêtres avec Échap.</li>
        </ul>
        <p className="text-ui text-muted-foreground">
          Les règles de conception figurent dans <code>DESIGN.md</code>.
        </p>
        <DialogClose asChild>
          <Button variant="primary" className="self-end">
            Compris
            <ChevronRight />
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

export function DesignPreview() {
  const [open, setOpen] = useState(false);
  return (
    <div id="ensemble" className="min-h-dvh lg:pl-56">
      <aside className="fixed inset-y-0 left-0 hidden w-56 lg:block">
        <Navigation />
      </aside>
      <header className="sticky top-0 z-30 border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-[1320px] items-center justify-between gap-2 px-4 sm:h-[72px] sm:px-7 xl:px-10">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="size-10 lg:hidden" aria-label="Ouvrir la navigation">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" closeLabel="Fermer la navigation">
              <SheetTitle className="sr-only">Système de design</SheetTitle>
              <SheetDescription className="sr-only">Accès aux composants</SheetDescription>
              <Navigation onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          <Appearance />
          <Guide />
        </div>
      </header>
      <main className="@container mx-auto max-w-[1320px] px-4 pt-6 pb-12 sm:px-7 sm:pt-8 xl:px-10">
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.035em] sm:text-[34px]">
          Système de design
        </h1>
        <p className="mt-2 mb-6 text-[15px] text-muted-foreground">
          Identité visuelle et composants de l’interface OSIRIS.
        </p>
        <Samples />
      </main>
    </div>
  );
}
