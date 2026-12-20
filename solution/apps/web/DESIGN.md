---
name: OSIRIS
description: The visual system for the MedNumTrust HR assistant.
colors:
  n-0: "#ffffff"
  n-1: "#f5f7fa"
  n-2: "#eef2f6"
  n-3: "#e1e7ed"
  n-4: "#b6c3cf"
  n-5: "#8191a3"
  n-6: "#596c80"
  n-7: "#41566d"
  n-8: "#263c54"
  n-9: "#14243a"
  n-10: "#091729"
  wall: "#0e1d31"
  wall-raised: "#173f48"
  wall-line: "#2a3b50"
  wall-ink: "#ffffff"
  wall-ink-2: "#d1dce9"
  wall-ink-3: "#9fb1c6"
  mint: "#76e3d2"
  primary: "#00756e"
  primary-hover: "#005f59"
  primary-foreground: "#ffffff"
  accent: "#e1f5f1"
  accent-foreground: "#00655e"
  info: "#225ba8"
  info-wash: "#e6efff"
  violet: "#6442a0"
  violet-wash: "#f0ebfc"
  proof: "#087e97"
  proof-ink: "#0b6f86"
  proof-wash: "#def2f7"
  proof-tint: "#f1f9fb"
  brass: "#a88a4e"
  brass-ink: "#6b5628"
  brass-wash: "#f6f1e6"
  alert: "#a8322a"
  alert-wash: "#fbeeec"
  caution: "#8a5a00"
  caution-wash: "#fbf3e3"
  destructive-foreground: "#ffffff"
typography:
  wordmark:
    fontFamily: "Geist Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "23px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.075em"
  evidence-title:
    fontFamily: "Georgia, ui-serif, serif"
    fontSize: "19px"
    fontWeight: 500
    lineHeight: 1.375
  title:
    fontFamily: "Geist Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 600
    lineHeight: 1.35
  answer:
    fontFamily: "Geist Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.96875rem"
    fontWeight: 400
    lineHeight: 1.62
  passage:
    fontFamily: "Georgia, ui-serif, serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.65
  cartel-title:
    fontFamily: "Georgia, ui-serif, serif"
    fontSize: "14.5px"
    fontWeight: 500
    lineHeight: 1.43
  body:
    fontFamily: "Geist Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: 1.5
  ui:
    fontFamily: "Geist Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: "1.25rem"
  meta:
    fontFamily: "Geist Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: "1.1rem"
  label:
    fontFamily: "Geist Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: "1rem"
    letterSpacing: "0.12em"
  mono:
    fontFamily: "Geist Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "11.5px"
    fontWeight: 400
    lineHeight: 1.625
    fontFeature: "\"tnum\" 1"
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  2xl: "16px"
spacing:
  hairline: "1px"
  label-indent: "24px"
  label-pad: "16px"
  panel-pad: "24px"
  column-gutter: "40px"
  turn-gap: "32px"
  title-bar: "72px"
  rail: "224px"
  reading-column: "640px"
  evidence-column: "452px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-outline:
    backgroundColor: "{colors.n-0}"
    textColor: "{colors.n-9}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "36px"
  button-outline-hover:
    backgroundColor: "{colors.n-1}"
  button-ghost:
    textColor: "{colors.n-7}"
    rounded: "{rounded.md}"
    size: "32px"
  button-ghost-hover:
    backgroundColor: "{colors.n-2}"
    textColor: "{colors.n-9}"
  button-quiet-inline:
    textColor: "{colors.n-6}"
    typography: "{typography.meta}"
    rounded: "{rounded.sm}"
    padding: "0 6px"
    height: "28px"
  button-quiet-inline-hover:
    textColor: "{colors.n-9}"
  citation-marker:
    backgroundColor: "{colors.proof-wash}"
    textColor: "{colors.proof-ink}"
    rounded: "{rounded.sm}"
    height: "18px"
    width: "18px"
  citation-marker-hover:
    backgroundColor: "{colors.proof}"
    textColor: "{colors.n-0}"
  citation-marker-selected:
    backgroundColor: "{colors.proof-ink}"
    textColor: "{colors.n-0}"
  provenance-label:
    backgroundColor: "{colors.n-0}"
    textColor: "{colors.n-9}"
    padding: "12px 16px 10px"
    width: "440px"
  provenance-entry-selected:
    backgroundColor: "{colors.proof-tint}"
  learned-credit:
    backgroundColor: "{colors.brass-wash}"
    textColor: "{colors.brass-ink}"
    typography: "{typography.meta}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
  question-bubble:
    backgroundColor: "{colors.n-2}"
    textColor: "{colors.n-9}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "10px 14px"
  composer-field:
    backgroundColor: "{colors.n-0}"
    textColor: "{colors.n-9}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "8px 8px 8px 16px"
  tag:
    backgroundColor: "{colors.n-0}"
    textColor: "{colors.n-8}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "2px 8px"
  tag-muted:
    backgroundColor: "{colors.n-2}"
    textColor: "{colors.n-6}"
  rail:
    backgroundColor: "{colors.wall}"
    textColor: "{colors.wall-ink-2}"
    width: "{spacing.rail}"
  rail-item-active:
    backgroundColor: "{colors.wall-raised}"
    textColor: "{colors.mint}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "8px 10px"
  evidence-panel:
    backgroundColor: "{colors.n-0}"
    textColor: "{colors.n-9}"
    padding: "20px 24px"
    width: "{spacing.evidence-column}"
  language-toggle-on:
    backgroundColor: "{colors.n-9}"
    textColor: "{colors.n-0}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    height: "24px"
---

# OSIRIS by MedNumTrust

OSIRIS helps employees, managers and HR staff read an answer, check its source and decide what to do next. Give the answer the most room. Keep its provenance close, with details one action away.

## Working with the system

Run `npm run dev` in `solution/apps/web` and open [the component preview](http://localhost:8000/design-preview). The French examples use local state and make no HR requests. The production route returns 404.

- [Global styles](src/app/globals.css) define Tailwind v4 theme variables, the neutral scale and the assistant's evidence colors. Use semantic utilities such as `bg-card` and `text-muted-foreground`.
- [components.json](components.json) configures shadcn/ui with the New York style, CSS variables and Lucide. Import primitives from `@/components/ui` and merge overrides with `cn` from `@/lib/utils`.
- [ThemeProvider](src/components/theme-provider.tsx) defaults to light. The light, dark and system choices persist under `osiris-theme` in the current browser. The root class changes both application and portalled surfaces.

## Identity and color

The [OSIRIS mark](public/osiris.svg) combines a central eye, an orbit and a four-point star. Use [Brand](src/components/brand.tsx) on navy or deep teal with a white wordmark and the MedNumTrust endorsement. Allow at least a quarter of the icon width on each side. Keep the landscape illustration in the brand specimen clear of the lettering.

| Role | Light | Dark | Application |
| --- | --- | --- | --- |
| Sidebar | `#0E1D31` | `#0E1D31` | Navigation, mint active text on `#173F48` |
| Primary | `#00756E` | `#67D9CA` | Main action and focus ring |
| Background | `#F5F7FA` | `#091422` | Workspace |
| Card | `#FFFFFF` | `#14243A` | Panels, menus and dialogs |
| Foreground | `#14243A` | `#F1F6FB` | Titles, answers and controls |
| Muted foreground | `#596C80` | `#ADBED1` | Hints, metadata and placeholders |
| Border | `#E1E7ED` | `#2C425B` | Dividers and panel outlines |

Use `text-primary-foreground` on primary fills. Use the stronger `border-input` to identify fields. Aim for at least 4.5 to 1 contrast for body text and 3 to 1 for essential control boundaries. Pair every status color with a label. Cyan identifies proof and brass identifies knowledge learned from a correction. Use neutral bars with tabular values for retrieval scores.

## Typography and spacing

Geist Sans and Geist Mono ship locally through the `geist` package. Set page titles in 34px semibold, reducing to 28px on narrow screens. Use 18px semibold panel titles, 14–15px body text, 13px controls and 12px metadata. Reserve tracked 11px uppercase labels for short navigation groups. Use Geist Mono for identifiers, SQL, values and locators.

Keep assistant answers near 65 characters per line at 15.5px with 1.62 line spacing. The existing evidence viewer uses a system serif for document titles and passages. Keep language-specific product strings in the assistant copy module. Use a narrow no-break space before a French question mark.

Follow a 4px spacing rhythm. The preview uses a 224px navigation rail, 72px toolbar, 40px wide-screen gutters, 20px gaps and 24px panel padding. Below 1024px navigation moves into a left sheet. Stack panels when their shared container is narrower than 740px. Use 16px outer gutters on phones.

Keep 1px panel borders and a slight shadow. Use 6px corners for badges, 8–10px for controls, 12px for menus and 16px for panels and dialogs. Reserve floating shadows for overlays.

## Component conventions

- **Button** defaults to outline. Use primary for the main action, secondary for tinted emphasis, ghost or quiet for supporting actions and destructive for removal. Prefer 44px controls on touch screens. Give icon-only controls an accessible name and a tooltip.
- **Input** takes native attributes. Provide a visible label, connect hints through `aria-describedby` and use `aria-invalid` with a specific correction.
- **Card** groups one topic. Use CardHeader, CardTitle, CardDescription, CardContent and CardFooter as needed. Keep related rows together with dividers.
- **Avatar** accepts AvatarImage and AvatarFallback. Supply initials or a generic user icon. Hide duplicate identities from screen readers when the name is adjacent.
- **Badge** carries a short status. Neutral, success, info, warning, destructive and violet variants pair text with a tinted background.
- **DropdownMenu**, **Dialog**, **Sheet** and **Tooltip** use Radix. Compose triggers with `asChild`. Give each dialog a title, description and localized close label. Verify keyboard entry, Escape and focus restoration.
- **Skeleton** reserves space while loading. Announce progress once on its parent. Use **EmptyState** for a successful empty result and **ErrorState** with a recovery action for a failed request. Keep diagnostic details out of user-facing errors.

## Authenticated workspace

The [workspace layout](src/app/(workspace)/layout.tsx) and its pages check the same server session on each request. Keep the role and profile tied to that session. Demo sign-in goes through the server on [the login page](http://localhost:8000/login). Password sign-in and access requests show their integration status and validate locally.

Use a 224px navy rail, a 72px collapsed rail and a left drawer below 1024px. The toolbar provides page context, language, appearance, a shortcut to the composer and access to the verified profile. Settings and sign-out remain reachable at the bottom of the rail. [Navigation](src/components/workspace/navigation.ts) groups destinations by role. Give an item a path only after its protected page is available.

## Assistant conventions

Conversation history opens from the 56px conversation toolbar. Keep the 640px reading column and allow up to 452px for selected evidence. On smaller screens evidence opens in a right sheet. Keep questions right-aligned, answers full width, 32px between turns and the composer pinned below the conversation.

Connect a provenance label to each answer with a 24px hairline. Pair an inline numbered citation with its matching evidence marker. Show the title, section and version or a SQL row count. Clearly mark superseded sources. For clarification or refusal, show the reason and any available follow-up. For unavailability, explain the interruption and omit feedback controls.

Use 150ms color transitions and a visible 2px keyboard outline. The cited span draws in once as evidence opens. Respect reduced motion for the highlight, sheets, skeletons, transitions and scrolling.
