# Brief for Developer 2 (FastAPI / AI) — after milestone M1a

Hi! The database foundation and the API contracts are ready on
`BRANCH_OSIRIS_FULLSTACK`. Here is what you need to start `apps/agents`.

## 1. Start the database

```bash
cd solution
docker compose up -d && docker compose logs -f init   # wait for "initialization complete"
```

No `.env` and no LLM key are needed. PostgreSQL is not exposed on the host. To
reach it from your FastAPI container, join the compose network `backend` at
host `db:5432`, database `mednumtrust`. For local debugging:
`docker compose exec db psql -U osiris_bootstrap -d mednumtrust`.

## 2. Database connections

Use `osiris_ai` (`OSIRIS_AI_DB_PASSWORD`) for trusted service operations and
`osiris_reader` (`OSIRIS_READER_DB_PASSWORD`) for generated SQL. Use separate
pools. Follow [the transaction sequence in database.md](database.md#running-generated-sql-required-pattern-for-appsagents)
to authorize each reader transaction. Only use the validated user from the gateway.
The reader defaults to `search_path = secure`.

- No identity means 0 rows, and a forged identity means 0 rows: the database
  fails closed.
- The identity cannot be changed later in the same transaction, and it is gone
  after COMMIT or ROLLBACK. This makes it safe with connection pools.
- As `osiris_reader` you cannot call functions like `set_config` or
  `set_identity`, write, or create objects. If your query hits
  `permission denied`, treat it as a refusal or retry signal, not a bug to
  work around.
- Manager salary questions about their team: use
  `secure.team_salary_summary`. It shows `scope`, `group_size`, `suppressed`
  and `avg_base_salary`, and the average is only given when the group has at
  least 5 people. `secure.salaries` shows individual rows only to the owner,
  or to everyone for hr_admin.
- Directory questions (name, title, department, site, work e-mail,
  manager): `secure.employee_directory` or `secure.employees`. In
  `secure.employees`, using a colleague's employment terms (`hire_date`,
  `contract_type`, `work_mode`, `fte`, `status`) or `gender`, `birth_date`,
  `termination_reason` raises SQLSTATE 42501 `OSIRIS_RESTRICTED`: answer
  "not available for your role". Never `SELECT *` on `employees` for
  colleagues.
- Statistics: follow the table "Statistics: which interface the AI agent
  must use" in `docs/database.md`. In short, org statistics for employees and
  managers come from `secure.workforce_summary` (headcount, FTE, breakdowns)
  and `secure.workforce_history` (headcount on January 1st, turnover). Team
  salary averages come from `secure.team_salary_summary`. When
  `suppressed = true`, say the figure is not available (fewer than 5 people).
- Never answer a company-wide question from a row-filtered view
  (`salaries`, `leave_*`, `performance_reviews`, `training_enrollments`)
  unless the role is hr_admin: for others these views only hold their scope.
- `employee_private` and `app_config` have no view at all. Refuse such
  questions before calling SQL.

**Still your job** (see `docs/database.md`, section "What the database does NOT enforce"):

- a SQL validator: single SELECT, `secure` objects only, function allowlist
- routing statistics questions to the right protected interface (table in `docs/database.md`)
- `DATE '2026-12-01'` instead of `now()`
- at most 200 rows
- output and memory filters for PII and secrets
- learning from feedback that can never widen access

## 3. Your schemas and migrations

- You own `knowledge`, `nl2sql` and `learning`. Their privileges are already
  granted (see `database/policies/020_grants.sql`).
- Put your tables in `database/migrations/0500_*.sql` through `0999_*.sql`.
  They run as `osiris_admin` inside the init transaction. Never edit a
  migration after it has been applied; add a new one.
- The `extensions` schema has pgvector: use `extensions.vector(<dims>)`.
- The ingestion role `osiris_ingestion` (password `OSIRIS_INGESTION_DB_PASSWORD`)
  can write to `knowledge` and `nl2sql` but cannot read HR data.

## 4. Contracts you implement (`solution/contracts/`)

- `POST /v1/chat`: request `internal/agents-chat-request.schema.json`, response
  `internal/agents-chat-response.schema.json`.
- `POST /v1/feedback/learn`: `internal/feedback-process-request` →
  `internal/feedback-process-response`. It is called synchronously, and the jury
  harness waits only about 2 s before asking follow-up questions.
- Errors: `internal/error.schema.json` with a non-2xx status. (Updated in
  M1b:) `apps/web` maps them to a sanitized official error with a non-2xx
  status. It never turns them into a fake answer. See `docs/ai-service-handoff.md`.
- Echo `message_id` unchanged. `apps/web` owns sessions and memory: you receive
  `history` and `preferences`, and you return `memory_updates`.
- The `reference_date` is always `2026-12-01`.
- Check your payloads with `bash solution/scripts/test-contracts.sh`, and add
  your own examples to `contracts/examples/` (synthetic values only).

## 5. Rules we share

- No changes to `data/`, `eval/` or the challenge files. Everything goes in `solution/`.
- No secrets in Git. `.env` is ignored; `.env.example` holds placeholders only.
- No hardcoded answers to benchmark questions.
- `apps/web` is mine and `apps/agents` is yours. Contract changes go in one
  change that updates the schemas, the examples and the tests, reviewed by both.

**Update (M1b done):** the gateway is ready. Read `docs/ai-service-handoff.md`
for what your service must expose (including `GET /health` reporting
`"mode": "real"`) and how to plug it into Compose.
