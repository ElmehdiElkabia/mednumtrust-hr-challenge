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

Status: **milestone M1b**. The database, the shared contracts (M1a) and the
Next.js gateway (M1b) are ready. The gateway serves the official
`POST /chat` and `POST /feedback` on port 8000. The AI service
(`apps/agents`, Developer 2) is not integrated yet, so the stack answers
`/chat` with 503 until it is. For development, a synthetic stub can stand in
for it (never for the jury).

```
solution/
├── apps/web/          Next.js 16 gateway: official API, sessions, memory, feedback, telemetry
├── apps/agents/       FastAPI AI service (Developer 2, not integrated yet)
├── contracts/         JSON Schemas v0, synthetic examples, contract tests
├── database/          migrations · views · policies · initialization · tests
├── tools/agents-stub/ DEVELOPMENT-ONLY synthetic AI stub (not an AI)
├── scripts/           test-web.sh · test-database.sh · test-contracts.sh · compose checks
├── docs/              architecture · database · web · ai-service-handoff · teammate-brief
├── benchmarks/        our evaluation sets (official harness stays in ../eval)
├── monitoring/        observability dashboards (later)
├── docker-compose.yml db + init + web (the jury command)
├── compose.stub.yml   development overlay: adds the stub, sets OSIRIS_AI_MODE=mock
└── .env.example       configuration template (development placeholders only)
```

## Start

Jury / real mode (the AI service will be added to this file by Developer 2):

```bash
cd solution
docker compose up -d --build
curl -s localhost:8000/api/ready    # 503 "not_ready" until apps/agents is integrated
```

Development with the synthetic stub (answers start with `[STUB]` and are not
real; `/api/ready` reports `"ai_mode":"mock"`):

```bash
cd solution
docker compose -f docker-compose.yml -f compose.stub.yml up -d --build
curl -s localhost:8000/chat -H 'content-type: application/json' \
  -d '{"session_id":"demo","user":{"employee_id":35,"role":"employee"},"message":"Bonjour"}'
```

Use `/api/health` for process liveness and `/api/ready` for configuration,
database and AI availability. The default AI chat budget is 50 seconds
within the evaluator's 60-second default. [Gateway configuration](docs/web.md#configuration)
covers timeouts and optional outbound access for the future AI service.

Generated SQL uses a dedicated `osiris_reader` login. Set a distinct
`OSIRIS_READER_DB_PASSWORD` in production and rerun init on existing volumes.
See [database.md](docs/database.md#running-generated-sql-required-pattern-for-appsagents)
for the two-pool authorization sequence.

No `.env` and no LLM key are required. Init is idempotent. Only port 8000 is
published.

Note: M1b renames `OSIRIS_AGENTS_URL` to `OSIRIS_AI_SERVICE_URL` (same
default). An old `.env` that still has the old name keeps working, because
the old variable is simply no longer read.

## Test

```bash
bash scripts/test-contracts.sh    # python3 + jsonschema; no Docker
bash scripts/test-database.sh     # Docker; isolated "osiris-test" project, cleaned up afterwards
bash scripts/test-web.sh          # Docker + Node; isolated "osiris-webtest" project, cleaned up afterwards
```

`test-web.sh` covers contract-type drift, typecheck, lint, unit tests,
compose rules, the Docker build and startup, integration tests (services
against PostgreSQL), e2e HTTP tests (restart persistence, AI outage, mode
mismatch), log privacy, telemetry labelling, and an official-evaluator
**smoke** test. The smoke test only proves API compatibility: with the stub,
its scores are not measurements.

`test-database.sh` covers:

- compose config rules, startup and first init
- 441 column-level checks against `data/hris/mednumtrust_hr.db`, plus baseline counts
- repeated init (idempotency) and persistence across restart and `down`/`up`
- checksum tamper detection, atomic rollback and production secret checks
- the access matrix for the dev personas (employee, manager, hr_admin), restricted tables and cross-user isolation
- the read-only generated-SQL role, missing or forged identity, and k ≥ 5 salary aggregates
- the M1b app and monitoring tables and their privileges

Details: [docs/web.md](docs/web.md) · [docs/database.md](docs/database.md) · [contracts/README.md](contracts/README.md) · [docs/architecture.md](docs/architecture.md) · [docs/ai-service-handoff.md](docs/ai-service-handoff.md)
