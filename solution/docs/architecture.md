# OSIRIS architecture (target, and what exists after M1b)

```
jury / browser ──HTTP :8000──▶ web (Next.js, apps/web)          [M1b ✔]
                                 │  POST /chat, POST /feedback (official contract)
                                 │  identity check, sessions, memory, feedback storage,
                                 │  output gate, telemetry, /api/health, /api/ready
                                 ▼  internal network only, X-Internal-Token, mode check
                               agents (FastAPI, apps/agents)     [Developer 2]
                                 │  router, NL2SQL, RAG, guardrails, learning
                                 │  (until then: tools/agents-stub, development only)
                                 ▼
                               db (PostgreSQL 16 + pgvector)     [M1a ✔, app tables M1b ✔]
                                 public (HRIS, unreachable) · secure (protected views)
                                 app · knowledge · nl2sql · learning · monitoring · evaluation
```

## Ownership

| Area | Owner | Path |
|---|---|---|
| Next.js UI and API gateway, sessions, memory storage, monitoring UI | Developer 1 | `apps/web` |
| Development AI stub (temporary) | Developer 1 | `tools/agents-stub`, `compose.stub.yml` |
| Database, roles, protected views, migrations 0001–0499 | Developer 1 | `database/` |
| Compose, CI, scripts | Developer 1 | `docker-compose.yml`, `scripts/` |
| Shared contracts | both (changes reviewed by both) | `contracts/` |
| FastAPI, AI pipeline, RAG, NL2SQL, guardrails logic, learning, migrations 0500–0999 | Developer 2 | `apps/agents`, `database/migrations/05xx+` |

## Decisions (M1a)

- **The database is the last line of defense, not the only one.** Protected
  views, a signed transaction-scoped identity, forced RLS on restricted tables
  and a read-only reader role mean that wrong SQL cannot return another
  person's salary or any NIR, IBAN or medical value. See `docs/database.md`
  for what still has to be enforced in the services.
- **The data stays in place.** The HRIS schema and CSV files are read from
  `../data/hris` through read-only mounts, so the original tables, types and
  keys are reproduced exactly. 441 column-level aggregates are checked against
  the official SQLite build.
- **One transaction per init.** Init either succeeds completely or changes
  nothing. Applied migrations are immutable (checksums).
- **No LLM in the data layer.** Init needs no API key and no network: the
  compose network is internal.
- **Pinned image.** `pgvector/pgvector:0.8.1-pg16` is pinned by its multi-arch
  digest, so amd64 and arm64 jury machines get the same image.
- **One published port in the end:** `web:8000`. `db` and `agents` are never
  published.
- **No `docker-compose.override.yml`,** because Compose would load it
  automatically on the jury machine.

## Decisions (M1b)

- **Thin routes, testable services.** Route handlers only parse HTTP. The
  chat, feedback and readiness services take their dependencies (database, AI
  client, logger) as parameters, so tests can run them against PostgreSQL
  with a scripted AI.
- **One AI seam.** `AiService` is the only way to reach the AI. The stub and
  `apps/agents` use the same HTTP contract, so switching between them is
  configuration only.
- **Honest errors.** Assistant decisions are HTTP 200. Infrastructure failures
  are 5xx with a sanitized body, never a fake answer (see `docs/web.md`).
- **Mock can never pass as real.** The AI service declares its mode in
  `/health`. `apps/web` refuses a mismatch, production refuses mock, and
  telemetry is labelled `ai_mode`, with no model metrics for mock traffic.
- **No connection held during inference.** Two short transactions surround
  the AI call.
- **One migration system.** SQL files in `database/migrations`, applied by
  `init`. Drizzle is only a typed query builder, and a test detects drift.
- **Contracts are code.** The web gateway validates every request and response
  against the shared JSON Schemas with Ajv, and its TypeScript types are
  generated from them.
- **Compose networks.** `backend` is internal. Only `web` joins `edge` and
  publishes port 8000. The future real AI service also joins `ai_egress`,
  internal unless `OSIRIS_AI_NETWORK_INTERNAL=false` enables outbound access.
  PostgreSQL, init and the stub stay on `backend` only.
- **Explicit overlays.** `compose.stub.yml` (development stub) and
  `scripts/compose.test.yml` (tests) are always passed with `-f`. No
  `docker-compose.override.yml`.

## LLM provider (not part of M1a or M1b)

The provider is configurable through `LLM_PROVIDER`, `LLM_BASE_URL`,
`LLM_MODEL` and `LLM_API_KEY`. Development may use a hosted API where
permitted. Ollama (`OLLAMA_BASE_URL`, on the host) remains a supported
alternative. The jury provider is not confirmed yet, so nothing in the
database or contracts depends on a provider.
