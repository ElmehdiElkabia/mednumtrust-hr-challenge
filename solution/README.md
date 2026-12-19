# Your solution goes here

Suggested layout (adapt freely):

```
solution/
├── docker-compose.yml        # db (PostgreSQL + pgvector) + api, one-command start
├── ingestion/                # PDF / HTML / OCR-VLM / chunking → SQL
├── nl2sql/                   # Datrics KB training, retrieval, generation, validation
├── rag/                      # document retrieval, reranking, citations
├── guardrails/               # input, data-layer access control, output filters
├── memory/                   # short-term, long-term, feedback learning
├── api/                      # POST /chat, POST /feedback
├── monitoring/               # logs + dashboard
└── benchmarks/               # your own evaluation sets and notebooks
```

The jury starts your system with `docker compose up` from this folder and calls `http://<host>:8000/chat`.

---

# Team OSIRIS — implementation

Status: **milestone M1a**. This milestone adds the database, Docker Compose and
the shared API contracts. The web gateway (`apps/web`, Developer 1) and the
AI service (`apps/agents`, Developer 2) are not started yet; their directories
are placeholders.

```
solution/
├── apps/web/          Next.js UI + official API gateway (Developer 1, M1b)
├── apps/agents/       FastAPI AI service (Developer 2)
├── contracts/         JSON Schemas v0, synthetic examples, contract tests
├── database/          migrations · views · policies · initialization · tests
├── scripts/           test-database.sh · test-contracts.sh · check_compose_config.py
├── docs/              architecture.md · database.md · teammate-brief.md
├── benchmarks/        our evaluation sets (official harness stays in ../eval)
├── monitoring/        observability (later)
├── docker-compose.yml db (PostgreSQL 16 + pgvector) + init (one-shot)
└── .env.example       configuration template (development placeholders only)
```

## Start

```bash
cd solution
docker compose up -d
docker compose logs init      # "initialization complete"
```

No `.env` and no LLM key are required. Init is idempotent, so running it again
is safe.

## Test

```bash
bash scripts/test-contracts.sh    # python3 + jsonschema; no Docker
bash scripts/test-database.sh     # Docker; isolated "osiris-test" project, cleaned up afterwards
```

`test-database.sh` covers:

- compose config rules, startup and first init
- 441 column-level checks against `data/hris/mednumtrust_hr.db`, plus baseline counts
- repeated init (idempotency) and persistence across restart and `down`/`up`
- checksum tamper detection, atomic rollback and production secret checks
- the access matrix for the dev personas (employee, manager, hr_admin), restricted tables and cross-user isolation
- the read-only generated-SQL role, missing or forged identity, and k ≥ 5 salary aggregates

Details: [docs/database.md](docs/database.md) · [contracts/README.md](contracts/README.md) · [docs/architecture.md](docs/architecture.md)
