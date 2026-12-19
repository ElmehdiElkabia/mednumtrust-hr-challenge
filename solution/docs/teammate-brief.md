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

## 2. Your database role: `osiris_ai`

- Password: `OSIRIS_AI_DB_PASSWORD` (default `dev-only-change-me-ai`).
- Never connect as `osiris_bootstrap`, and never read `public.*`: access is denied by design.
- HR data is available only through **`secure.*` views**. They have the same
  names and columns as the original tables, so the seed SQL in
  `data/nl2sql_seed/examples.jsonl` runs unchanged with `search_path = secure`.

**Run every generated SQL query exactly like this** (one transaction per question):

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT secure.set_identity(%(employee_id)s, %(role)s);   -- from the request's user, bound params
SET LOCAL ROLE osiris_reader;
SET LOCAL search_path = secure;
<validated SELECT>
ROLLBACK;
```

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
- `employee_private` and `app_config` have no view at all. Refuse such
  questions before calling SQL.

**Still your job** (see `docs/database.md`, section "What the database does NOT enforce"):

- a SQL validator: single SELECT, `secure` objects only, function allowlist
- an aggregate-only policy with k ≥ 5 on directory attributes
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
- Errors: `internal/error.schema.json` with a non-2xx status. `apps/web`
  converts them into a safe answer, so the official API never sees an `error` key.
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

Next on my side (M1b): the Next.js foundation and API gateway (`/chat` and
`/feedback` on :8000, sessions, memory and feedback storage), with an
`apps/agents` stub that follows these contracts until your service is ready.
