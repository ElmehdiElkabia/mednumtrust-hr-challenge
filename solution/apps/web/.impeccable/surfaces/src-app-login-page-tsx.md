---
version: 1
slug: "src-app-login-page-tsx"
primary_target: "src/app/login/page.tsx"
related_targets: ["src/app/register/page.tsx"]
---

# Login and access request

Scope: /login and /register (src/app/login/page.tsx, src/app/register/page.tsx).
Mode: Operate. The visitor signs in, or asks HR for an account.
Audience: hackathon jury and MedNumTrust employees, on a laptop in an office or at home; phones secondary.
Job: reach /assistant as a verified persona in one action; understand that accounts are granted by HR, never self-assigned.
Proof: the three demo personas come live from GET /api/auth/personas (HRIS-verified name, job title, department, site, role). Login posts only the persona id to POST /api/auth/demo-login.
Constraints: no password or registration backend exists, so both forms validate inline and then state plainly that nothing was sent. No role picker. No HRIS writes. Official /chat and /feedback untouched. French by default, English switch, light/dark/system theme from the 06.2 system.
Open decisions: corporate sign-in provider (directory, SSO) and the HR access-request workflow are not chosen; both forms stay marked "intégration en attente" until they exist.

## Direction contract

THESIS: Signing in is the first proof. Every account offered is a real HRIS identity the server vouches for, and every path that is not wired says so before anyone types. It refuses the category default: a stock split screen with a photo, social sign-in buttons and a form that pretends to work.

OWN-WORLD: The 06.2 world. A navy wall field (#0E1D31) owns the left 46% in both themes, carrying the mint (#76E3D2) mark and an orbital trust map: the mark's eye at the centre, three orbits tilted like the logo (-32°), source nodes labelled in Geist Mono with real dataset names, and one mint thread at a time linking a source to the eye. The right side is the workspace: n-1 page, white 16px panels with a 1px border and the slight panel shadow, 44px fields with the input border, teal primary, 6px badges, Geist Sans.

STORY: The visitor reads that OSIRIS links each HR answer to its source, sees the corporate sign-in is pending, picks Employee, Manager or HR from live directory cards and lands in the assistant. On /register they learn access is requested, verified by HR and never self-granted.

FIRST VIEWPORT: 1440×900. Left: brand at 48px insets, orbit map centred in the upper two thirds, 34px white headline and one 15px line at bottom left, a synthetic-data footnote. Right: FR/EN and theme controls top right; a 400px column vertically centred: 34px heading, one line, email, password with eye toggle, full-width "Se connecter", the pending note, then the demo panel with three persona rows (the working primary action), then the request-access link. Phone: a compact navy band with brand and headline above the form.

FORM: seed: none (pinned) "Design a beautiful two-column desktop layout. Left side: Deep navy background … Right side: Clean white authentication area."

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
