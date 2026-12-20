"use client";

import {
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  CircleHelp,
  Copy,
  Download,
  FileText,
  Folder,
  Heart,
  LoaderCircle,
  Mail,
  MoreHorizontal,
  Plus,
  RotateCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { Brand } from "@/components/brand";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/state";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Landscape } from "@/components/landscape";

function Hint({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

const colors = [
  ["wall", "Marine"],
  ["primary", "Sarcelle"],
  ["mint", "Menthe"],
  ["foreground", "Texte"],
  ["muted-foreground", "Ardoise"],
  ["background", "Fond"],
] as const;

function watchTheme(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributeFilter: ["class"] });
  return () => observer.disconnect();
}

function palette() {
  const style = getComputedStyle(document.documentElement);
  return colors
    .map(([name]) =>
      style
        .getPropertyValue("--color-" + name)
        .trim()
        .toUpperCase(),
    )
    .join(" ");
}

function Palette({ copy }: { copy: (value: string) => void }) {
  const codes = useSyncExternalStore(watchTheme, palette, () => "").split(" ");
  return (
    <Card id="couleurs" className="@container">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Couleurs</CardTitle>
        <span className="flex items-center gap-1.5 text-meta text-muted-foreground">
          <Copy className="size-3.5" />
          Cliquer pour copier
        </span>
      </div>
      <CardContent className="grid grow grid-cols-3 gap-3 @min-[360px]:grid-cols-6 @min-[360px]:gap-2 @min-[480px]:gap-3">
        {colors.map(([name, label], i) => {
          const code = codes[i] ?? "";
          return (
            <button
              type="button"
              key={name}
              aria-label={"Copier " + label + " " + code}
              disabled={!code}
              onClick={() => copy(code)}
              className="group flex flex-col rounded-lg text-left"
            >
              <span
                className="mb-2.5 min-h-16 w-full grow rounded-lg border border-foreground/10 transition-transform group-hover:-translate-y-0.5 sm:min-h-20"
                style={{ backgroundColor: "var(--color-" + name + ")" }}
              />
              <span className="text-meta font-medium @min-[480px]:text-ui">{label}</span>
              <span className="mt-0.5 font-mono text-label text-muted-foreground @min-[480px]:text-meta">{code}</span>
            </button>
          );
        })}
      </CardContent>
    </Card>
  );
}

function Typography() {
  return (
    <Card id="typographie">
      <CardTitle>Typographie</CardTitle>
      <CardContent className="flex grow flex-col justify-evenly divide-y divide-border">
        <div className="flex items-center gap-5 pb-4">
          <span className="w-20 text-[52px] leading-tight font-semibold tracking-tighter" aria-hidden>
            Aa
          </span>
          <div>
            <p className="text-base font-semibold">Geist Sans</p>
            <p className="mt-1 text-ui text-muted-foreground">Titres, textes et interface</p>
          </div>
        </div>
        <div className="flex items-center gap-5 pt-4 font-mono">
          <span className="w-20 text-[48px] leading-tight tracking-tighter text-primary" aria-hidden>
            Aa
          </span>
          <div>
            <p className="text-base font-semibold">Geist Mono</p>
            <p className="mt-1 text-ui text-muted-foreground">0123456789 &amp; % #</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function Buttons({ notify }: { notify: (label: string) => void }) {
  const [favorite, setFavorite] = useState(false);
  return (
    <Card id="boutons">
      <CardTitle>Boutons</CardTitle>
      <CardContent className="flex grow flex-col justify-between gap-3">
        <div className="flex flex-wrap gap-2.5">
          <Button variant="primary" size="lg" onClick={() => notify("Action principale activée")}>
            <Plus />
            Principal
          </Button>
          <Button size="lg" onClick={() => notify("Action secondaire activée")}>
            Secondaire
          </Button>
          <Button size="lg" variant="ghost" onClick={() => notify("Bouton discret activé")}>
            Discret
            <ArrowRight />
          </Button>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Button variant="destructive" onClick={() => notify("Simulation de suppression")}>
            <Trash2 />
            Supprimer
          </Button>
          <Button disabled>Désactivé</Button>
          <Button variant="secondary" disabled aria-busy>
            <LoaderCircle className="animate-spin" />
            En cours
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <Hint label="Favori">
            <Button size="icon" aria-label="Favori" aria-pressed={favorite} onClick={() => setFavorite(!favorite)}>
              <Heart className={favorite ? "fill-primary text-primary" : ""} />
            </Button>
          </Hint>
          <Hint label="Envoyer">
            <Button size="icon" variant="primary" aria-label="Envoyer" onClick={() => notify("Simulation d’envoi")}>
              <Send />
            </Button>
          </Hint>
          <Hint label="Plus d’options">
            <Button size="icon" variant="ghost" asChild>
              <a href="#menus" aria-label="Plus d’options">
                <MoreHorizontal />
              </a>
            </Button>
          </Hint>
          <span className="ml-1 text-ui text-muted-foreground">Boutons avec infobulle</span>
        </div>
      </CardContent>
    </Card>
  );
}

function Fields() {
  const [email, setEmail] = useState("lina@");
  const [invalid, setInvalid] = useState(true);
  return (
    <Card id="champs">
      <CardTitle>Champs de saisie</CardTitle>
      <CardContent className="space-y-4">
        <label className="block text-ui font-medium">
          Recherche
          <span className="relative mt-1.5 block">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" placeholder="Rechercher un document…" className="pl-9" />
          </span>
        </label>
        <label className="block text-ui font-medium">
          Adresse e-mail
          <Input
            className="mt-1.5"
            type="email"
            value={email}
            required
            autoComplete="off"
            onChange={({ target }) => {
              setEmail(target.value);
              setInvalid(!target.validity.valid);
            }}
            aria-invalid={invalid}
            aria-describedby="email-hint"
          />
        </label>
        <p id="email-hint" aria-live="polite" className="-mt-2.5 text-meta text-alert">
          {invalid && "Saisissez une adresse e-mail valide."}
        </p>
      </CardContent>
    </Card>
  );
}

function Badges() {
  return (
    <Card id="badges">
      <CardTitle>Badges et avatars</CardTitle>
      <CardContent className="flex grow flex-col justify-between gap-5">
        <div className="flex flex-wrap gap-2">
          <Badge variant="success">
            <Check />
            Validé
          </Badge>
          <Badge variant="info">En cours</Badge>
          <Badge variant="warning">En attente</Badge>
          <Badge variant="destructive">Refusé</Badge>
          <Badge variant="violet">Formation</Badge>
          <Badge>Archivé</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-4 border-t border-border pt-5">
          <Avatar aria-hidden>
            <AvatarFallback>LA</AvatarFallback>
          </Avatar>
          <Avatar aria-hidden>
            <AvatarFallback className="bg-info-wash text-info">SB</AvatarFallback>
          </Avatar>
          <Avatar aria-hidden>
            <AvatarFallback className="bg-violet-wash text-violet">NM</AvatarFallback>
          </Avatar>
          <Avatar aria-label="Profil sans photo" role="img">
            <AvatarFallback className="bg-muted text-muted-foreground">
              <UserRound className="size-5" />
            </AvatarFallback>
          </Avatar>
        </div>
      </CardContent>
    </Card>
  );
}

const icons = { Sparkles, CalendarDays, FileText, Folder, Wallet, Bell, Mail, ShieldCheck, CircleHelp, Star };

function Menus({ copy, notify }: { copy: (value: string) => void; notify: (label: string) => void }) {
  return (
    <Card id="menus">
      <CardTitle>Menus et dialogues</CardTitle>
      <CardContent className="flex flex-wrap gap-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>
              Options
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => copy(location.href)}>
              <Copy />
              Copier le lien
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a href="/osiris.svg" download>
                <Download />
                Télécharger le logo
              </a>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="primary">Ouvrir une fenêtre</Button>
          </DialogTrigger>
          <DialogContent closeLabel="Fermer">
            <DialogTitle>Confirmer l’action ?</DialogTitle>
            <DialogDescription>Cette démonstration ne modifie aucune donnée.</DialogDescription>
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button>Annuler</Button>
              </DialogClose>
              <DialogClose asChild>
                <Button variant="primary" onClick={() => notify("Action confirmée")}>
                  Confirmer
                </Button>
              </DialogClose>
            </div>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

function States() {
  const [state, setState] = useState("Vide");
  return (
    <Card id="etats" className="@min-[740px]:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>États</CardTitle>
        <div className="flex flex-wrap gap-1" role="group" aria-label="État à afficher">
          {["Vide", "Chargement", "Erreur"].map((name) => (
            <Button
              key={name}
              size="sm"
              aria-pressed={name === state}
              variant={name === state ? "secondary" : "ghost"}
              onClick={() => setState(name)}
            >
              {name}
            </Button>
          ))}
        </div>
      </div>
      {state === "Vide" && <EmptyState title="Aucun document" description="Les documents partagés apparaîtront ici." />}
      {state === "Chargement" && (
        <div role="status" className="mx-auto w-full max-w-md space-y-3 py-6">
          <span className="sr-only">Chargement des documents</span>
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-4" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      )}
      {state === "Erreur" && (
        <ErrorState
          title="Documents indisponibles"
          description="Le chargement a échoué."
          action={
            <Button size="sm" onClick={() => setState("Vide")}>
              <RotateCw />
              Réessayer
            </Button>
          }
        />
      )}
    </Card>
  );
}

export function Samples() {
  const [message, notify] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => notify(""), 2400);
    return () => clearTimeout(timer);
  }, [message]);

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      notify("Copié · " + value);
    } catch {
      notify("Copie indisponible · " + value);
    }
  }

  return (
    <div className="grid gap-5 @min-[740px]:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] [&>div]:scroll-mt-24 [&>div:target]:ring-2 [&>div:target]:ring-ring">
      <div
        id="identite"
        className="@container relative isolate flex min-h-56 @max-[740px]:min-h-[max(14rem,42cqw)] flex-col items-start justify-center gap-8 overflow-hidden rounded-2xl bg-wall px-6 xl:px-8"
      >
        <Landscape />
        <div className="relative">
          <Brand large />
        </div>
        <Button asChild className="relative border-0 bg-white text-wall hover:bg-white/90 focus-visible:outline-white">
          <a href="/osiris.svg" download>
            <Download />
            Logo SVG
          </a>
        </Button>
      </div>
      <Palette copy={copy} />
      <Typography />
      <Buttons notify={notify} />
      <Fields />
      <Badges />
      <Card id="icones">
        <div className="flex items-center justify-between">
          <CardTitle>Icônes</CardTitle>
          <span className="text-ui text-muted-foreground">Lucide</span>
        </div>
        <CardContent className="grid grid-cols-5 justify-items-center gap-3">
          {Object.entries(icons).map(([name, Icon]) => (
            <Hint key={name} label={name}>
              <Button
                size="icon"
                variant="ghost"
                className="size-10"
                aria-label={"Copier " + name}
                onClick={() => copy(name)}
              >
                <Icon className="size-5" />
              </Button>
            </Hint>
          ))}
        </CardContent>
      </Card>
      <Menus copy={copy} notify={notify} />
      <States />
      <div
        role="status"
        className="pointer-events-none fixed inset-x-4 bottom-6 z-50 mx-auto w-fit max-w-[90vw] rounded-xl bg-foreground px-4 py-3 text-background shadow-floating empty:hidden wrap-anywhere"
      >
        {message}
      </div>
    </div>
  );
}
