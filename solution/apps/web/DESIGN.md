---
name: OSIRIS
description: The HR assistant by MedNumTrust that hangs a provenance label on every answer.
colors:
  wall: "#123b41"
  wall-raised: "#1a4a51"
  wall-line: "#2d5a60"
  wall-ink: "#f1f6f6"
  wall-ink-2: "#c4d8d7"
  wall-ink-3: "#93b2b1"
  proof: "#1aa6c4"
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
  n-0: "#ffffff"
  n-1: "#f3f5f4"
  n-2: "#e5eae9"
  n-3: "#cbd3d2"
  n-4: "#aab6b7"
  n-5: "#889597"
  n-6: "#5f6d72"
  n-7: "#45545a"
  n-8: "#2e3b40"
  n-9: "#172225"
  n-10: "#0b1416"
typography:
  wordmark:
    fontFamily: "Hanken Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.16em"
  evidence-title:
    fontFamily: "Source Serif 4, ui-serif, Georgia, serif"
    fontSize: "19px"
    fontWeight: 500
    lineHeight: 1.375
  title:
    fontFamily: "Hanken Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 600
    lineHeight: 1.35
  answer:
    fontFamily: "Hanken Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.96875rem"
    fontWeight: 400
    lineHeight: 1.62
  passage:
    fontFamily: "Source Serif 4, ui-serif, Georgia, serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.65
  cartel-title:
    fontFamily: "Source Serif 4, ui-serif, Georgia, serif"
    fontSize: "14.5px"
    fontWeight: 500
    lineHeight: 1.43
  body:
    fontFamily: "Hanken Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: 1.5
  ui:
    fontFamily: "Hanken Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: "1.25rem"
  meta:
    fontFamily: "Hanken Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: "1.1rem"
  label:
    fontFamily: "Hanken Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: "1rem"
    letterSpacing: "0.14em"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "11.5px"
    fontWeight: 400
    lineHeight: 1.625
    fontFeature: "\"tnum\" 1"
rounded:
  sm: "4px"
  md: "6px"
  lg: "10px"
spacing:
  hairline: "1px"
  label-indent: "24px"
  label-pad: "16px"
  panel-pad: "24px"
  column-gutter: "40px"
  turn-gap: "32px"
  title-bar: "56px"
  rail: "248px"
  reading-column: "640px"
  evidence-column: "452px"
components:
  button-primary:
    backgroundColor: "{colors.wall}"
    textColor: "{colors.wall-ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.wall-raised}"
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
    textColor: "{colors.wall-ink}"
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

# Design System: OSIRIS

## Overview

**Creative North Star: "Museum labels"**

A gallery wall and its labels. A deep teal wall carries the navigation; the work happens on cool gallery white; every answer hangs a white wall cartel from a hairline leader that says what the answer rests on, where exactly it comes from, which version is in force, and when knowledge learned from a correction was used. The answer is the exhibit; the label is the proof. This replaces the category default of a grey chat column with tiny source chips.

The world is drawn, not lit. Depth comes from 1px hairlines on white paper, never from drop shadows. Color is scarce and semantic: cyan means proof and only proof, brass means something was learned from a person's correction, and everything else is ink over one fixed neutral ramp tinted from the wall. Type does the curatorial work: a clean grotesque for the interface, Source Serif 4 italic for the titles of documents and the passages they contribute, JetBrains Mono for locators, SQL and scores.

Motion is restrained to one authored gesture: when a source opens, its cited span is drawn in like a highlighter across the passage, and the rest of the conversation steps back slightly so the evidence leads.

**Key Characteristics:**
- Deep teal wall rail, gallery-white work area, pure-white labels and panels.
- One label form per answer state, hung from its answer by a hairline leader.
- Cartel entries: serif italic document title plus locator, then section and version state.
- Cyan reserved for proof; brass reserved for learned knowledge.
- Hairlines only; no drop shadows.
- French first, English one toggle away; French typographic spaces honoured.

## Colors

A cool, nearly monochrome gallery with two reserved accents that each mean exactly one thing.

### Primary
- **Gallery Wall Teal** (#123b41): the navigation rail, the primary button (send, submit correction), focus rings, caret and native accent color. Raised state on the wall is **Wall Raised** (#1a4a51); dividers on the wall are **Wall Line** (#2d5a60).
- **Wall Ink** (#f1f6f6, #c4d8d7, #93b2b1): text on the rail in three tints drawn from the wall itself, for primary, secondary and tertiary text.

### Secondary
- **Proof Cyan** (#1aa6c4): the proof signal: hover fill of a citation marker and the 2px underline of the cited span.
- **Proof Ink** (#0b6f86): proof as text and as a filled marker: unselected marker numerals, the selected marker fill, the evidence panel's header marker.
- **Proof Wash** (#def2f7): unselected citation marker ground and the cited span fill.
- **Proof Tint** (#f1f9fb): the selected entry row inside a provenance label.

### Tertiary
- **Credit Brass** (#a88a4e) with **Brass Ink** (#6b5628) on **Brass Wash** (#f6f1e6): the learned-knowledge credit line on a label, its dot, and the bordered "nouveau" tag that fades once the line has been seen.

### Neutral
- **The fixed ramp** (n-0 #ffffff through n-10 #0b1416): n-0 is label and panel paper; n-1 is the gallery-white work area; n-2 is inner dividers, question bubbles and muted tags; n-3 is label and layout hairlines and selection; n-4 to n-8 draw retrieval scores and secondary text; n-9 is ink; n-10 is the ink on a cited span and selected text.
- **Alert** (#a8322a on #fbeeec) and **Caution** (#8a5a00 on #fbf3e3): states only where they carry meaning; caution marks the service-unavailable label icon.

### Named Rules
**The Proof Is Cyan Rule.** Cyan and its proof tints appear only on citation markers, the selected source entry, the evidence header marker and the cited span. Text selection uses n-3 so selected text never reads as proof.

**The Brass Credit Rule.** Brass appears only on the learned-knowledge credit line; it is the visible trace that OSIRIS improved from a correction.

**The One Ramp Rule.** Every neutral, including retrieval score bars, comes from the numbered n-0 to n-10 ramp; no ad hoc greys.

## Typography

**Interface Font:** Hanken Grotesk (ui-sans-serif, system-ui fallback), a calm humanist grotesque for every control, answer and label.
**Document Font:** Source Serif 4, normal and italic, for document titles and cited passages: the voice of the source, not of the interface.
**Mono Font:** JetBrains Mono for locators, file paths, SQL, result cells, scores, citation numerals and keyboard hints. All three are self-served through `next/font`.

### Hierarchy
- **Wordmark** (700, 19px, line-height 1, tracking 0.16em): OSIRIS on the rail, set in type until a mark exists.
- **Evidence title** (Source Serif 4 italic 500, 19px, 1.375): the document title atop the evidence panel.
- **Title** (600, 17px, 1.35): SQL evidence heading. Bar titles (conversation title, evidence header) sit at 600, 15px.
- **Answer** (400, 15.5px, 1.62, max 65ch): assistant answers.
- **Passage** (Source Serif 4 400, 15px, 1.65, max 60ch): the cited passage in the evidence panel.
- **Cartel title** (Source Serif 4 italic 500, 14.5px): document titles inside a provenance label.
- **Body** (400, 14.5px): questions, composer, empty-state prompts.
- **UI** (500, 13px, 20px leading): buttons, rail items, label state copy.
- **Meta** (400, 12px): locators beside titles, section and version lines, hints.
- **Label** (600, 11px, uppercase, tracking 0.12 to 0.14em): label headers, rail group names, evidence section headings, tags.
- **Mono** (11 to 12.5px, tabular figures): data that must line up.

### Named Rules
**The Source Speaks Serif Rule.** Serif italic belongs to documents: their titles and passages. Interface text never uses the serif.

**The French Spacing Rule.** In French copy, a narrow no-break space (U+202F) precedes "?" and a no-break space (U+00A0) precedes ":". All copy lives in `copy.ts`, in French and English.

## Layout

A three-column app shell at desktop: the 248px rail, a fluid centre with a 56px title bar and a reading column of 640px (720px with 40px gutters), and a 452px evidence column. The rail becomes inline at 1024px and the evidence column at 1280px; below those widths each is a sheet (rail from the left at up to 280px, evidence from the right at up to 440px). Questions sit right-aligned; answers run full column; each label is indented 24px (16px on small screens) and joined to its answer by a matching hairline leader. Turns are separated by 32px. The composer is pinned at the bottom of the centre column behind a hairline. Spacing follows Tailwind's 4px rhythm.

## Elevation & Depth

Flat. Depth is drawn with 1px hairlines: n-3 for label borders, layout seams and outer table borders, n-2 for inner dividers. Raised surfaces are only tonal: white paper (n-0) on gallery white (n-1), wall-raised on wall. The sheet overlay dims with n-10 at 35%.

**Shadow Vocabulary:** none for elevation. The only `box-shadow` in the system is the cited span's `inset 0 -2px 0 var(--color-proof)`, an underline, not a lift.

**The Hairline Rule.** No drop shadows anywhere; if a surface needs separating, draw a 1px line.

## Shapes

Small, quiet radii: 4px for markers, tags, the credit line and SQL blocks; 6px for buttons, rail items and the language toggle; 10px for the composer field and question bubbles (the bubble's bottom-right corner tightens to 2px toward the asker). Provenance labels and the evidence panel are square-cornered, like printed cartels. The persona initials are the one full circle.

## Components

### Buttons
Quiet and functional; teal is spent only on the action that matters.
- **Primary** (wall on wall-ink, 6px, 32 to 36px tall, UI type): send and submit correction. Hover wall-raised. The composer's send stays teal even when the field is empty; pressing it then returns focus to the field.
- **Outline** (white, n-3 border, n-9 text): clarification follow-ups and secondary actions. Hover border n-4 on n-1.
- **Ghost** (n-7, hover n-2 ground): icon buttons such as the narrow-screen menu.
- **Quiet inline** (n-6 meta text, 28px): Utile, Pas utile, Proposer une correction. Pressed rating darkens to n-9 with a filled icon.
- Disabled is 45% opacity; focus is the global 2px wall outline at 2px offset (wall-ink on the rail).

### Provenance label (signature)
The wall cartel. White, 1px n-3 border, max 440px, 12/16/10px padding, a 24px hairline leader from its left edge at 18px. Header in the uppercase label style, n-6, with an aside (source count, "Base RH"). Exactly one form per state:
- **Answered:** entries in cartel form: a mono proof-ink number, the serif italic title plus meta locator on line one, section heading and version state on line two. Selected entry gets proof-tint ground and a filled proof-ink number. SQL entries take a sans title ("Requête SQL") with row count. Archived documents follow as struck serif italic rows in n-6 with "archivée, écartée au profit de la version N".
- **Refused / clarification:** n-7 icon and title, explanation in UI type, optional outline follow-up buttons.
- **Unavailable:** caution cloud-off icon and a one-line explanation; no feedback bar.
- **Learned credit:** brass-wash strip with a brass dot, the origin in semibold brass-ink, and a "nouveau" tag that fades over 700ms after 1.6s fully in view.

### Citation marker
An 18px mono numeral inline in the answer: proof-wash with proof-ink at rest, proof with white on hover, filled proof-ink when its source is open.

### Evidence panel
White column with a 56px header that repeats the filled proof-ink marker beside "Source". Body: serif italic title, mono path and locator, bordered tags (in force, version, language; archived is muted), the section heading, then the passage in serif with the cited span drawn in. Then retrieved passages as rows with a monochrome score bar (n-8 at 0.80 and above, n-6 at 0.60 and above, n-4 below, n-3 for archived and struck) and a mono score, then the rewritten question. SQL evidence shows the query in a mono n-1 block and rows in a hairline table (a single row becomes a two-column definition list). As a sheet, initial focus lands on the dialog content.

### Rail
The wall. Wordmark with "by MedNumTrust", a hairline-bordered "Nouvelle question" with its mono shortcut, conversations grouped by date under uppercase labels, active item on wall-raised in wall-ink, and the persona block (initials disc, name, role and site, one-line scope) behind a wall-line hairline.

### Composer
A hairline above; a white field with an n-3 border and 10px radius that turns wall on focus, growing to 168px; the teal send button; a meta hint below.

### Title bar
56px with an n-2 hairline: conversation title, a bordered preview tag, the "MNT-RH Assistant" descriptor, and the FR/EN toggle (on state n-9 with white text).

### Motion
One authored motion, `osiris-cite-draw`: the cited span's wash grows from 0 to 100% over 700ms on the expo ease (cubic-bezier(0.16, 1, 0.3, 1)) after 120ms. Opening a source dims other turns to 70% over 300ms. Evidence content fades and slides 8px in over 300ms. Thread auto-scroll is smooth and instant under reduced motion; reduced motion disables the cite draw and collapses all transitions.

## Do's and Don'ts

### Do:
- **Do** hang every answer's label from a 1px n-3 hairline leader, 24px long, and keep one label form per state.
- **Do** set document titles in Source Serif 4 italic with the locator beside them and the section and version on the next line.
- **Do** use proof-ink (#0b6f86) for proof text and proof-wash (#def2f7) for marker and cited-span grounds.
- **Do** draw retrieval scores on the neutral ramp only.
- **Do** keep every string in `copy.ts`, with U+202F before "?" and U+00A0 before ":" in French.
- **Do** honour reduced motion: no cite draw, instant scroll.

### Don't:
- **Don't** use cyan for anything that is not proof: not for links, focus, selection, brand or decoration.
- **Don't** use brass for anything except knowledge learned from a correction.
- **Don't** add drop shadows; the cited span's 2px inset underline is the only box-shadow.
- **Don't** introduce greys outside n-0 to n-10.
- **Don't** set interface text in the serif.
- **Don't** add a second authored motion beside the cite draw.
