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

Status: **integrated**. The Next.js gateway serves the official `POST /chat` and
`POST /feedback` on port 8000 and calls the real HR agent (FastAPI, Qwen 2.5 3B and
Qwen3 embeddings through Ollama). Everything runs on one PostgreSQL database with pgvector.
Results on the 43 public questions: [reports/final_evaluation.md](reports/final_evaluation.md).

```
solution/
├── apps/web/          Next.js 16 gateway: official API, sessions, memory, feedback, telemetry, dashboards
├── apps/agents/       Docker image of the AI service; its Python code is in this folder:
│     internal_api.py  internal HTTP service · agent.py main flow · guardrails.py · answering.py
│     ingestion/       PDF, HTML and OCR → chunks → embeddings
│     nl2sql/          question → checked SQL · tools/ the only tools the agent may call
├── contracts/         JSON Schemas v0, synthetic examples, contract tests
├── database/          platform migrations, views and policies · agent/ the agent's own SQL
├── tools/agents-stub/ DEVELOPMENT-ONLY synthetic AI stub (not an AI)
├── scripts/           setup, tests, evaluation
├── reports/           results of the official questions and of the real-AI tests
├── docs/              architecture · database · web · assistant · ingestion · ai-service-handoff
├── docker-compose.yml           the jury command: db, init, web, ollama, models, agents-init, agents
├── compose.host-ollama.yml      development: use the Ollama installed on this computer
├── compose.local-models.yml     development: Ollama in Docker, models from a folder of this computer
├── compose.stub.yml             development: the stub instead of the AI
└── .env.example                 configuration template (development placeholders only)
```

## Start

Jury / real mode. The first start downloads the two models (about 2.5 GB) and
indexes the documents. Docker needs about 6 GB of memory:

```bash
cd solution
docker compose up -d --build
curl -s localhost:8000/api/ready    # 503 until the models are ready, then {"status":"ready","ai_mode":"real",...}
```

With Ollama already installed on the computer (faster on a Mac, where Docker cannot use the GPU):

```bash
ollama pull qwen2.5:3b && ollama pull qwen3-embedding:0.6b
cd solution
docker compose -f docker-compose.yml -f compose.host-ollama.yml up -d --build
```

With the models already on the computer (in `~/.ollama/models`) but Ollama in Docker: nothing is downloaded.

```bash
cd solution
docker compose -f docker-compose.yml -f compose.local-models.yml up -d --build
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
covers timeouts and optional outbound access for a hosted model.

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

With the real models, in an environment of its own (project "osiris-aitest", ports 8100 and 55432, random secrets
in `.env.test`, native Ollama):

```bash
uv venv --python 3.12 .venv-test && uv pip install -p .venv-test -r requirements-test.txt
bash scripts/test-env.sh up                                                              # build, start, wait until ready
bash scripts/test-env.sh run .venv-test/bin/python scripts/check_real_scenarios.py       # real questions and measures
bash scripts/test-env.sh run .venv-test/bin/python scripts/run_evaluation.py --name final  # the 43 official questions
bash scripts/test-faults.sh                                                              # model or database down, restarts
bash scripts/test-env.sh down                                                            # removes this environment only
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
