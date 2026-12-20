"use client";

import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { DropdownMenu as Menu, ToggleGroup } from "radix-ui";
import { useSyncExternalStore } from "react";
import type { Lang } from "@/components/assistant/types";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { AuthCopy } from "@/components/auth/copy";

type Tone = "workspace" | "wall";

export function LanguageSwitch({
  t,
  lang,
  onLang,
  tone = "workspace",
}: {
  t: AuthCopy;
  lang: Lang;
  onLang: (l: Lang) => void;
  tone?: Tone;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={lang}
      onValueChange={(v) => v && onLang(v as Lang)}
      aria-label={t.languageLabel}
      className={cn("flex rounded-lg p-1", tone === "wall" ? "bg-white/[0.07]" : "bg-muted")}
    >
      {(["fr", "en"] as const).map((l) => (
        <ToggleGroup.Item
          key={l}
          value={l}
          aria-label={t.languages[l]}
          className={cn(
            "h-9 min-w-10 rounded-md px-2.5 text-label font-semibold tracking-wider uppercase transition-colors",
            tone === "wall"
              ? "text-wall-ink-3 hover:text-wall-ink data-[state=on]:bg-wall-raised data-[state=on]:text-mint"
              : "text-muted-foreground hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-panel",
          )}
        >
          {l}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

const subscribeToMount = () => () => {};
const THEMES = [
  ["light", Sun],
  ["dark", Moon],
  ["system", Monitor],
] as const;

type ThemeMode = (typeof THEMES)[number][0];
const isThemeMode = (value: string | undefined): value is ThemeMode => THEMES.some(([mode]) => mode === value);

/** The stored theme is only known in the browser. */
function useStoredTheme() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeToMount,
    () => true,
    () => false,
  );
  const known: ThemeMode = isThemeMode(theme) ? theme : "light";
  return { current: mounted ? known : null, setTheme };
}

/** One-button theme menu for the phone header band. */
export function ThemeMenu({ t, tone = "wall" }: { t: AuthCopy; tone?: Tone }) {
  const { current, setTheme } = useStoredTheme();
  const Icon = THEMES.find(([mode]) => mode === current)?.[1] ?? Sun;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t.themeMenu(t.themes[current ?? "light"])}
          className={cn(
            "grid size-11 place-items-center rounded-lg transition-colors",
            tone === "wall"
              ? "bg-white/[0.07] text-wall-ink-2 hover:text-wall-ink"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Icon aria-hidden className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <Menu.RadioGroup value={current ?? ""} onValueChange={setTheme}>
          {THEMES.map(([mode, ItemIcon]) => (
            <Menu.RadioItem
              key={mode}
              value={mode}
              className="flex min-h-10 items-center gap-2.5 rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
            >
              <ItemIcon aria-hidden className="size-4" />
              {t.themes[mode]}
              <Menu.ItemIndicator className="ml-auto">
                <Check aria-hidden className="size-4 text-primary" />
              </Menu.ItemIndicator>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ThemeSwitch({ t }: { t: AuthCopy }) {
  const { current, setTheme } = useStoredTheme();
  return (
    <div role="group" aria-label={t.themeLabel} className="flex rounded-lg bg-muted p-1">
      {THEMES.map(([mode, Icon]) => (
        <Tooltip key={mode}>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => setTheme(mode)}
              aria-label={t.themes[mode]}
              aria-pressed={current === mode}
              className="grid size-9 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-panel"
            >
              <Icon aria-hidden className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t.themes[mode]}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}
