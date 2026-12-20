# apps/web — OSIRIS web gateway (Next.js)

Official API (`POST /chat`, `POST /feedback`), sessions, conversation memory,
feedback storage and telemetry. Full documentation: [../../docs/web.md](../../docs/web.md).

```bash
npm ci
npm run typecheck        # TypeScript strict
npm run lint             # ESLint (next core-web-vitals + typescript)
npm test                 # unit tests (no Docker)
npm run contracts:types  # regenerate src/types/contracts.generated.ts after a schema change
npm run contracts:check  # fails if the generated types are stale
bash ../../scripts/test-web.sh   # full suite: Docker stack, integration, e2e, evaluator smoke
```

`npm run dev` starts Next.js on port 8000. It needs the `OSIRIS_*` variables
(see `../../.env.example`) and a reachable database and AI service. The usual
way to run the app is Docker Compose from `solution/`.

Rules: no UI page at `/chat` or `/feedback` (reserved for the API; the future
interface lives at `/assistant`). No AI logic here. Database changes go in
`solution/database/migrations`, not in this folder.
