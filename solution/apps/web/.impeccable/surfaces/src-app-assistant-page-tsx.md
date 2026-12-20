---
version: 1
slug: "src-app-assistant-page-tsx"
primary_target: "src/app/assistant/page.tsx"
related_targets: ["src/app/layout.tsx","src/app/globals.css"]
---

# Surface brief: Assistant conversation with evidence panel

- **Scope:** the signed-in assistant screen (planned route `/assistant`): app shell, conversation, provenance labels, evidence panel, composer, feedback. Login, dashboards and directory inherit this world later.
- **Mode:** Operate.
- **Audience:** MedNumTrust staff signed in as a demo persona (employee, manager, HR admin); the jury watching a projected live demo.
- **Job:** ask an HR question, get a scoped answer, check its proof, rate or correct it.
- **Proof:** cited policy passages (file, page or section, version in force), SQL and rows, ranked retrieved passages, rewritten question.
- **Demo goal (confirmed):** a viewer understands within seconds that OSIRIS gets better from feedback.
- **Constraints:** PRODUCT.md (roles, no raw HTML or external images in answers, French default with English switch, OSIRIS leads with "by MedNumTrust").
- **Scene:** staff at office desks in Paris, Lyon and Tunis in daylight and office lighting, asking between tasks; the jury in a bright room watching a projector. Light work area, committed deep teal shell.

## Direction contract

**THESIS:** Every answer hangs a provenance label, like a museum wall cartel: what the answer rests on, where exactly it comes from, which version is in force, and when knowledge learned from a correction was used. It refuses the category default of a grey chat column with tiny source chips.

**OWN-WORLD:** A gallery wall and its labels. Deep teal wall #123B41 carries the navigation rail; the work area sits on cool gallery white #F3F5F4; provenance labels are pure white with a 1px hairline #CBD3D2 and a hairline leader to their answer. Ink #172225 over one fixed numbered neutral ramp, which also draws retrieval scores. Cyan #1AA6C4 means proof and nothing else: citation markers, the selected source, the highlighted passage. A brass #A88A4E credit line marks knowledge learned from a correction. Hanken Grotesk for the interface, Source Serif 4 italic for document titles and cited passages, JetBrains Mono for locators, SQL and scores. Depth from hairlines only, no shadows.
- Raise from Gate board: a newly learned correction stays marked on its label until the person has seen it.
- Raise from Design annual: depth comes only from 1px hairlines; no drop shadows anywhere.
- Raise from Streaming wall: opening a source dims the rest of the conversation slightly so the evidence leads.
- Raise from Software manual: each answer state (answered, refused, needs clarification, service down) has exactly one label form.
- Raise from Airport signs: cyan is reserved for proof; nothing else uses it.
- Raise from Darkroom record: neutrals come from one fixed numbered ramp, also used for retrieval scores.

**STORY:** The person sees who they are signed in as and what their role lets them see, asks in French or English, and reads the answer. Its label shows at a glance which documents or data it rests on and which outdated version was set aside. Opening any label entry shows the exact passage, or the SQL and rows, beside the conversation. They rate or correct the answer; when a later answer uses that correction, its label carries a brass credit line, marked new until seen.

**FIRST VIEWPORT:** 1440×900. A 248px deep teal rail: OSIRIS wordmark with "by MedNumTrust", "Nouvelle question" with ⌘K, conversations grouped by date, and at the bottom the persona block with name, role, site and a one-line scope. Centre: a 56px title bar (conversation title, MNT-RH Assistant descriptor, FR/EN switch), then a reading column of at most 640px on gallery white: questions right-aligned in tinted bubbles, answers in 15.5px text with cyan numbered markers, each followed by its provenance label indented 24px on a hairline leader, then Useful, Not useful and Suggest a correction. The composer is pinned at the bottom with a teal send button and is the primary action. Right: a 452px white evidence panel for the selected entry: title, mono path and locator, version tags, the passage in serif with the cited span highlighted in cyan, ranked retrieved passages on the neutral ramp, the rewritten question, and SQL with rows when SQL was used.

**FORM:** Museum labels (wall cartels and provenance entries), position 6 of the ordered grounded list; seed:aa155d733410c66d.

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

## Open decisions

- OSIRIS mark: none exists yet; the wordmark is set in type until one is drawn.
- Dark theme: not decided; the scene sets light as the primary theme.
- Font hosting: self-hosted files through `next/font/local` (offline Docker builds) versus `next/font/google`.
- Provenance for learned knowledge: the official `/chat` answer has no field saying a correction was used; the AI service must expose it before the brass credit line can show real data.
- Building needs approval to install the shadcn/ui base packages and milestone 05.2 (session-bound browser chat route).
