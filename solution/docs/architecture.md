# OSIRIS architecture (target, and what exists after M1a)

```
jury / browser ──HTTP :8000──▶ web (Next.js, apps/web)          [M1b]
                                 │  POST /chat, POST /feedback (official contract)
                                 │  sessions, memory, feedback storage, monitoring
                                 │  identity normalisation, safe fallbacks
                                 ▼  internal network only, X-Internal-Token
                               agents (FastAPI, apps/agents)     [Developer 2]
                                 │  router, NL2SQL, RAG, guardrails, learning
                                 ▼
                               db (PostgreSQL 16 + pgvector)     [M1a ✔]
                                 public (HRIS, unreachable) · secure (protected views)
                                 app · knowledge · nl2sql · learning · monitoring · evaluation
```

## Ownership

| Area | Owner | Path |
|---|---|---|
| Next.js UI and API gateway, sessions, memory storage, monitoring UI | Developer 1 | `apps/web` |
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

## LLM provider (not part of M1a)

The provider is configurable through `LLM_PROVIDER`, `LLM_BASE_URL`,
`LLM_MODEL` and `LLM_API_KEY`. Development may use a hosted API where
permitted. Ollama (`OLLAMA_BASE_URL`, on the host) remains a supported
alternative. The jury provider is not confirmed yet, so nothing in the
database or contracts depends on a provider.
