# Database

## How PostgreSQL works here

PostgreSQL 16 with the pgvector extension runs in Docker (image `pgvector/pgvector:pg16`, database
`mednumtrust`, data in the `pgdata` volume). It holds two things:

- the HR tables (employees, leave, salaries, ...), loaded from `data/hris`;
- the document store used for semantic search: `documents`, `document_chunks`, `embeddings`.

Ollama is not in Docker. It runs natively on the Mac.

## How pgvector works

An embedding model turns a text into a list of numbers (a vector). Texts with a similar meaning give
vectors that point in a similar direction. pgvector stores these vectors and compares them with the
cosine distance operator `<=>`: 0 means the same direction, 1 means unrelated. The search returns the
chunks with the smallest distance to the question. Similarity is shown as `1 - distance`.

The vector size is not written in the code. `setup_database.py` measures it on the live embedding model and
creates the column with that size. Only vectors from the configured model are compared.

## Start and stop

All commands run from the repository root. If `solution/.env` does not exist yet, copy it from
`solution/.env.example`. The first step creates the secrets (see below).

```bash
solution/.venv/bin/python solution/scripts/setup_database.py --credentials-only

docker compose --env-file solution/.env --env-file solution/.env.admin \
  -f infra/docker-compose.yml -f solution/docker-compose.local.yml up -d --wait db

solution/.venv/bin/python solution/scripts/setup_database.py      # tables, roles, permissions, vector tables

docker compose --env-file solution/.env --env-file solution/.env.admin \
  -f infra/docker-compose.yml -f solution/docker-compose.local.yml stop db
```

Never use `docker compose down -v`: it deletes the data volume.

`solution/docker-compose.local.yml` overrides the supplied compose file so the database is published
on `127.0.0.1` only, with a generated administrator password instead of the well-known one.

## Environment variables and secrets

| File | Content | Used by |
|---|---|---|
| `solution/.env` | `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, pool size, timeouts | the application (`config.Settings`) |
| `solution/.env.admin` | administrator and `knowledge_writer` passwords | setup, ingestion and test scripts only (`config.DatabaseSetupSettings`) |

Both files are ignored by Git and created with mode 600. `setup_database.py --credentials-only` fills
the empty passwords with random values and never overwrites an existing one. The runtime code in
`database/`, `tools/` and `answering.py` never reads `.env.admin`.

## How the agent reaches the database

```mermaid
flowchart LR
    U[User question + identity from SSO] --> A[LLM]
    A -->|tool name + arguments| R[tools/registry.py]
    R -->|permission and argument check| T[SQL and vector tools]
    T -->|fixed SQL, identity in the transaction| P[(PostgreSQL + pgvector)]
    T -->|embedding of the question| O[Ollama]
    P -->|filtered rows| T
    T -->|result| A
    A --> F[Final answer]
```

1. The backend gives the identity (`UserContext`: employee id and role). It never comes from the message or the model.
2. `tool_schemas(user)` offers the model only the tools that role may call.
3. The model answers with a tool name and arguments. `execute_tool` refuses unknown tools, tools the role has no
   permission for, and any argument that is not declared (so an `employee_id` or `role` argument is rejected).
4. The tool runs fixed SQL on a read-only pooled connection. The identity is set with `set_config(..., true)`
   and lives only for that transaction.
5. Database errors reach the model as short safe messages, never SQL text or values.

## How permissions are enforced

| Role | May do |
|---|---|
| `chatbot_ro` (chatbot, read-only) | read the headcount view, the user's own rows of `leave_balances`, the `leave_types` labels, and the published documents allowed for the user's role; no writes |
| `knowledge_writer` (document ingestion, see [ingestion.md](ingestion.md)) | read and write the three document tables only |
| `hr_view_owner` (no login) | owns the headcount view; can read two columns of `employees` |
| administrator `postgres` | setup only |

- No privilege on `employees`, `employee_private`, `app_config`, `salaries`, `performance_reviews` or any other HR table except `leave_balances` and `leave_types` is given to `chatbot_ro`.
- Row-level security on `leave_balances`: a user sees only rows where `employee_id` equals the identity of the transaction. Without an identity, no row.
- The headcount view hides the result when fewer than 5 people are counted.
- Documents are visible only when `status = 'published'` and the user's role is in `metadata.allowed_roles`. A document without a proper `allowed_roles` list is visible to nobody. Chunks and embeddings follow their document.
- Connections are read-only; the pool resets session settings when a connection is returned; a statement timeout cancels slow queries.
- `check_database_health` is not given to any chat role, so the model cannot call it.

### Added for the assistant

`004_hr_views.sql` adds the schema `hr`: views that show each user only the rows and columns their role allows. `chatbot_ro` reads these views, still not the tables. `005_conversation.sql` adds the schema `memory` and the account `chat_memory`, which can write there and nowhere else. Its password is `DB_MEMORY_PASSWORD` in `.env`. `006_team_statistics.sql` adds the five-person limit (`chatbot.enough_people`) and the view `hr.my_team_salary`, which gives a manager one number: the average salary of their own direct reports. Details and the access table: [assistant.md](assistant.md).

## Verification scripts

```bash
cd solution
.venv/bin/python scripts/check_environment.py   # Phase 1 environment
.venv/bin/python scripts/check_database.py      # PASS / FAIL / SKIP for the database, security and tools
.venv/bin/python scripts/demo_agent_tools.py    # real LLM tool selection and semantic search
```

The tests create temporary documents with the prefix `__phase2_test__/` and delete only those.

## Limitations

- With raw SQL, `chatbot_ro` could call `set_config` or `SET` and choose another identity, or change its own password with `ALTER ROLE`. Generated SQL therefore always goes through `nl2sql/guard.py`, which accepts only `SELECT` on the `hr` views and refuses these calls. Never give a tool a way around it.
- Manager and `hr_admin` rights on other people's data are not exposed yet. All three roles currently get the same three tools.
- The search is exact (no ANN index). That is fast enough for a few hundred chunks and avoids an approximate index dropping permitted results.
- Re-running the supplied `scripts/load_postgres.py` drops the tables with `CASCADE`, which removes the policies and views. Run `setup_database.py` afterwards.
- One embedding dimension per table. Changing the embedding model means re-embedding into a new table.
- The generated administrator password applies only to a new data volume. An existing volume keeps its old password.
