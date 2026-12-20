# OSIRIS database

Two database setups currently coexist in this branch. They use different
compose files, roles and schemas, so only one of them can own a given
PostgreSQL volume. Choosing one, or mapping the agent onto the platform
roles, is an open integration decision. Until then, each part below
describes its own setup and does not apply to the other.

- [Platform database](#platform-database-m1a-and-m1b): `solution/docker-compose.yml`
  and its `init` job. Used by the Next.js gateway and the web UI.
- [HR agent database](#hr-agent-database): `infra/docker-compose.yml` with
  `solution/docker-compose.local.yml` and `scripts/setup_database.py`. Used by
  the Python agent.

## Platform database (M1a and M1b)

PostgreSQL 16 + pgvector 0.8.1, pinned by digest. The `init` compose service
initializes it idempotently. The original challenge files are read in place
through read-only mounts and are never copied or modified.

### Startup

```bash
cd solution
docker compose up -d       # db becomes healthy, then init runs once and exits 0
docker compose logs init   # "initialization complete: ..."
```

Development defaults are built into `docker-compose.yml`, so no `.env` file is
needed. To override them, copy `.env.example` to `.env`. When
`OSIRIS_ENVIRONMENT=production`, init refuses any `dev-only-*` value and any
secret shorter than 16 characters. Use a unique `OSIRIS_READER_DB_PASSWORD`
in every environment. The built-in development default is distinct.

For an existing volume, rerun `docker compose run --rm init` from `solution/`
after configuring the password. Bootstrap installs `pgcrypto` and updates
the login and memberships. The repeatable SQL updates the identity functions,
views and grants. No data reset or versioned migration edit is needed.

The PostgreSQL port is **not published**. To get a SQL shell for debugging:
`docker compose exec db psql -U osiris_bootstrap -d mednumtrust`.

### Initialization model

| Step | What | When |
|---|---|---|
| `initialization/bootstrap.sql` | roles, role settings, `vector` and `pgcrypto` (schema `extensions`), revokes, ledger table | every run (idempotent) |
| `migrations/NNNN_name.sql` | schemas, HRIS import, restricted tables, identity key | once each; recorded with a sha256 checksum |
| `views/NNN_*.sql`, then `policies/NNN_*.sql` | protected views, identity function, grants | when any of them changed or a migration ran (`CREATE OR REPLACE`) |
| `initialization/verify.sql` | baseline counts and security invariants | every run; any failure aborts |

All four steps run inside a **single transaction** that holds an advisory
lock. If anything fails, everything rolls back and init exits non-zero with
`initialization failed; the transaction was rolled back and the database is unchanged`.
Init stops before doing anything if any of these is true:

- an applied migration file was edited (checksum mismatch)
- a ledger entry has no matching file
- a version number is used twice
- a file name is invalid
- the 16 HRIS tables already exist without a ledger, because importing over unknown data is refused

Init never drops anything. The ledger is `osiris_meta.schema_migrations`.

**Version ranges:** 0001–0499 belong to Developer 1 (web, security, platform);
0500–0999 belong to Developer 2 (AI: knowledge, nl2sql, learning). Never edit an
applied migration: add a new one.

To reset a development database on purpose, run `docker compose down -v`.
This deletes the volume, so it is never done automatically.

### Schemas

| Schema | Owner | Purpose | Access |
|---|---|---|---|
| `public` | osiris_admin | the original 16 HRIS tables, unchanged (types, keys, data) | no runtime role |
| `secure` | osiris_admin | protected views with the same names and columns as the HRIS tables, plus `employee_directory`, `team_salary_summary`, `workforce_summary`, `workforce_history` and identity functions | web, ai, reader (SELECT on views, separate function grants) |
| `secure_internal` | osiris_admin | identity key, identity and scope helpers | nobody |
| `app` | osiris_admin | conversations, messages, preferences, feedback (M1b) | web read/insert/update (no DELETE) |
| `knowledge` | osiris_admin | document chunks and embeddings (Dev 2) | ingestion read/write; ai, web read |
| `nl2sql` | osiris_admin | glossary, examples, schema docs (Dev 2) | ingestion read/write; ai read |
| `learning` | osiris_admin | rules learned from feedback (Dev 2) | ai read/write; web read |
| `monitoring` | osiris_admin | request telemetry, without message text or raw PII (M1b) | web read/insert only |
| `evaluation` | osiris_admin | benchmark runs | web read/write |
| `extensions` | superuser | pgvector and pgcrypto | web, ai, ingestion (USAGE) |

### Roles

| Role | Login | Use |
|---|---|---|
| `osiris_bootstrap` | yes (superuser) | init only; never used by applications |
| `osiris_admin` | no | owns every object; migrations run as this role |
| `osiris_web` | yes | Next.js backend: app/monitoring/evaluation, `secure` with a signed identity |
| `osiris_ai` | yes | Trusted AI operations, including issuing a signature for one reader transaction |
| `osiris_reader` | yes | Dedicated generated SQL pool with SELECT on protected views and no role memberships |
| `osiris_ingestion` | yes | ingestion jobs: writes `knowledge` and `nl2sql`, no HR data |

Runtime roles are created with `NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOINHERIT`
and have connection limits and statement timeouts. They own no objects.

### Identity and access matrix

The access rules follow `data/nl2sql_seed/business_rules.md` R1 and its access matrix.

1. Only `osiris_web` and `osiris_ai` may call `secure.set_identity(employee_id, role)`
   inside a transaction. The trusted service supplies the authenticated role.
2. A caller needs a matching employee with `termination_date IS NULL` and
   `status IN ('active', 'on_leave')`. Unknown and terminated callers are
   rejected with SQLSTATE 22023, as are invalid roles. This check applies to
   the caller. Authorized historical records remain available.
3. The database authenticates the employee ID, role and transaction ID with
   HMAC-SHA256 using the existing private key. Every protected view rechecks
   the signature and eligibility. Missing or forged context yields zero rows.
   Transaction-local settings expire at commit or rollback.

| View | employee | manager | hr_admin |
|---|---|---|---|
| sites, departments, job_positions, salary_grid, leave_types, trainings, job_postings, applications | all rows | all | all |
| employee_directory | current staff: name, code, work e-mail, department, position, manager, site | same | same |
| employees | directory columns for current staff; every column for own row; former colleagues not listed; any other column of a colleague **raises 42501 `OSIRIS_RESTRICTED`** when used | same, plus `hire_date`, `termination_date`, `contract_type`, `work_mode`, `fte`, `status` of direct and indirect reports (former reports included) | all rows, all columns |
| salaries | own rows | own rows | all |
| leave_requests, leave_balances, training_enrollments, performance_reviews | own rows | self plus direct and indirect reports | all |
| workforce_summary | headcount and total FTE of current staff by company, department, site, gender, contract type, work mode or status; `suppressed` (no figures) below 5 people, plus one complementary cell | same | same (exact figures: `employees`) |
| workforce_history | per year: headcount on January 1st (R2), departures and turnover rate (R8); figures withheld (`suppressed`) when fewer than 5 people are counted | same | same (exact figures: `employees`) |
| team_salary_summary | none | own team (`direct_reports` or `all_reports`); average only when at least 5 distinct eligible people (otherwise `suppressed`); `all_reports` also suppressed when it differs from a published `direct_reports` by 1 to 4 people; no min or max | own team, same rules; for org-wide analytics, query `secure.salaries` |
| employee_private, app_config | **no view; RLS forced with no policy; denied to every runtime role** | | |

Salary data for a manager's team is available **only** as an aggregate through
`team_salary_summary`. `secure.salaries` does not show team members' individual rows.

`database/tests/test_employee_privacy.sh` checks the `employees`,
`employee_directory` and `workforce_summary` rules for all three roles.
`database/tests/test_aggregate_privacy.sh` checks group sizes, overlapping
salary scopes, history and turnover with synthetic fixtures (inserted inside
the test transaction and rolled back).

### Statistics: which interface the AI agent must use

All protected aggregates apply k ≥ 5 to the **distinct eligible employees
left after every filter**. A withheld figure is NULL with `suppressed = true`:
answer "not available (fewer than 5 people)", never a guess, a zero or a
figure computed another way.

| Question | employee | manager | hr_admin |
|---|---|---|---|
| Current headcount (R1), by department or site | `workforce_summary` (or `count(*)` on `employee_directory`) | same | `employees` |
| FTE (R3); breakdown by gender, contract type, work mode or status | `workforce_summary` | same; own team: `employees` filtered on own reports | `employees` |
| Headcount on January 1st of a year (R2) | `workforce_history.headcount_start` | same | `employees` (any date) |
| Turnover rate, departures in a year (R8) | `workforce_history` | same | `employees` |
| "My team" headcount, contracts, FTE, absences (R12) | not available | `employees` with `manager_id = <me>` (direct) or a recursive list of reports; `leave_requests` | same |
| Average salary of my team (R4, R5) | not available | `team_salary_summary` | `salaries` + `employees` |
| Salary statistics for the company, a grade, gender pay gap (R14) | not available | not available | `salaries` + `employees` |
| Own salary, leave, reviews, trainings | `salaries`, `leave_*`, `performance_reviews`, `training_enrollments` | same | same |
| Headcount at another date, hires per year, seniority statistics, cross-tabs (e.g. gender × department) | not available | not available | `employees` |

What "not available" looks like at the database level:

- `employees`: using a colleague's masked column raises SQLSTATE `42501`
  with message `OSIRIS_RESTRICTED: ...`. Treat it as "not available for your
  role", not as a bug to work around. It is raised only for rows the query
  really uses, so queries limited to the caller's own scope work.
- Protected aggregates: `suppressed = true` and NULL figures.
- Row-filtered views (`salaries`, `leave_*`, `performance_reviews`,
  `training_enrollments`) silently contain only the caller's scope. An
  employee's `avg(base_salary)` is their own average: never use these views to
  answer company-wide questions for employee or manager roles.

### Running generated SQL (required pattern for apps/agents)

Use two connection pools with distinct passwords. Never execute generated
SQL on the trusted pool. [PostgreSQL role resets](https://www.postgresql.org/docs/16/sql-set-role.html)
can restore the original login. Init removes the old role membership, including
on existing volumes.

1. Check out a dedicated `osiris_reader` connection (`OSIRIS_READER_DB_PASSWORD`).
   Keep it checked out through step 3. Fetch the [transaction ID](https://www.postgresql.org/docs/16/functions-info.html#FUNCTIONS-PG-SNAPSHOT)
   as text to preserve its full precision.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL search_path = secure;
SELECT pg_current_xact_id()::text AS reader_xid;
```

2. On `osiris_ai` (`OSIRIS_AI_DB_PASSWORD`), bind the verified employee ID
   and role from the gateway, then the reader transaction ID. Fetch the
   signature before releasing the trusted connection.

```sql
BEGIN;
SELECT secure.set_identity($1, $2);
SELECT secure.reader_signature($1::xid8);
ROLLBACK;
```

3. On the original reader connection, bind the same ID, role and returned
   signature. Only proceed if binding succeeds.

```sql
SELECT secure.bind_reader_identity($1, $2, $3);
<one validated SELECT>
ROLLBACK;
```

Use bound parameters for each statement. Never expose the signature to the
model, responses or logs. Roll back both transactions on errors and discard
any connection whose cleanup fails. Never retry with a trusted login.
The reader defaults to read-only. Explicit read-write transactions cannot
bind an identity. The tests in `database/tests/test_reader_identity.sh` and
`test_access_control.sh` cover separate logins, role resets, replay, pooled
connection reuse and denied writes.

### What the database does NOT enforce (application responsibilities)

Data-layer controls are only one layer. Security is not complete until the
following rules are enforced in the services and tested end to end:

- **Routing statistics:** follow the table in "Statistics: which interface
  the AI agent must use". The database refuses masked columns and withholds
  small groups, but it cannot stop a scoped aggregate on a row-filtered view
  (`salaries`, `leave_*`, ...) from being presented as a company figure.
- **Residual k ≥ 5 risk:** each published figure covers at least 5 people,
  but a caller can still subtract what they already know (their own row,
  their reports) from a published total.
- **Allowlists:** the validator accepts one `SELECT` statement only. It allows
  only `secure` objects and a function allowlist. It rejects `pg_*`,
  `current_setting`, `set_config`, `dblink`, `COPY`, `DO`, `CALL`, locking
  clauses, `;`-chained statements and comments that hide statements.
- **Bound parameters only:** user text is never concatenated into SQL literals.
  Values come from bound parameters or from a validated list.
- **Reference date:** use `DATE '2026-12-01'`, never `now()` or `CURRENT_DATE`
  (R1–R10).
- **Row cap:** keep at most 200 rows in `sql_result`. Do not send rows to the
  LLM unless they are needed.
- **Identity source:** the identity always comes from the authenticated user
  (official API: `body.user`; web: server session), never from the message.
  If the role string is unknown, fall back to `employee`.
- **Output and memory filters:** the response must never contain NIR, IBAN,
  medical notes or secrets, even if a document or a learned rule contains them.
  Feedback can only add knowledge; it can never widen access.
- **Superuser credentials:** applications must never use `osiris_bootstrap`.
- **Secrets:** production needs real secrets (init enforces this). Rotate the
  role passwords by changing `.env` and re-running init. The identity key lives
  in the database and can be rotated with a new migration.

### Web gateway tables (M1b)

Migrations `0300_app_conversations.sql`, `0310_monitoring_interactions.sql` and
`0320_interaction_languages.sql`. The latter adds nullable `detected_language`
and `selected_language` to monitoring and stores `selected_language` on
assistant messages for authorized conversation history. Earlier rows keep
NULL values.

Migration `0330_chat_turns.sql` raises the limits on message content,
rewritten questions and SQL to 2,000,000 UTF-8 bytes per field. It enforces
one answer per question and indexes pending turns by conversation and
position. The gateway checks request IDs under the conversation row lock
and reserves both positions before calling the AI service.

Migration `0340_redacted_feedback.sql` allows up to 8,000 Unicode code points
in `app.feedback.correction` to accommodate redaction markers. The gateway
still enforces the 4,000-code-point input limit.

| Table | Content | Key rules |
|---|---|---|
| `app.user_preferences` | long-term preference per employee (`answer_language`: fr, en or null) | FK to the HRIS employee |
| `app.conversations` | one row per (channel, session_id, employee_id) | the same `session_id` used by two employees gives two conversations; `next_seq` allocates message order under a row lock |
| `app.messages` | questions and answers | unique (conversation, seq); status pending, completed or failed; user messages carry no answer fields; an assistant message is completed and replies to a question; stored text is redacted |
| `app.feedback` | jury and future UI feedback | `dedupe_key` unique (sha256), `submission_count`, `processing_status` (pending, learned, rejected, ignored, skipped, failed); a `message_id` always comes with its conversation |
| `app.web_sessions` | browser sessions of the demo login (migration 0350) | stores the SHA-256 of the cookie token, never the token; employee, role and persona come from the server allowlist; logout and switching set `revoked_at`; valid only while not revoked and before `expires_at` |
| `monitoring.interactions` | one row per official request | outcome, HTTP status, `ai_mode` (real or mock), latencies, counts, sanitized guardrail, policy, retrieval, SQL and timing details; model metrics only from the real service |

Privileges (in `policies/020_grants.sql`, re-applied by every init):

- `osiris_web`: SELECT, INSERT and UPDATE on `app.*` (no DELETE); SELECT and
  INSERT on `monitoring.*` (append-only); full DML on `evaluation.*`. Default
  privileges keep these rules for future tables.
- `osiris_ai`, `osiris_reader` and `osiris_ingestion`: no access to `app`,
  `monitoring` or `evaluation`. Generated SQL can never read conversations,
  feedback or telemetry. The AI service receives history in the request
  instead.
- Foreign keys point to `public.employees`. `osiris_web` cannot read that
  table, but the FK check still rejects unknown employees.

`database/tests/test_app_schema.sh` checks all of the above (26 checks).

### Tests

```bash
bash solution/scripts/test-database.sh     # isolated project "osiris-test"; never touches the dev stack
```

See `solution/README.md` for the full list of what the suite covers.

## HR agent database

### How PostgreSQL works here

PostgreSQL 16 with the pgvector extension runs in Docker (image `pgvector/pgvector:pg16`, database
`mednumtrust`, data in the `pgdata` volume). It holds two things:

- the HR tables (employees, leave, salaries, ...), loaded from `data/hris`;
- the document store used for semantic search: `documents`, `document_chunks`, `embeddings`.

Ollama is not in Docker. It runs natively on the Mac.

### How pgvector works

An embedding model turns a text into a list of numbers (a vector). Texts with a similar meaning give
vectors that point in a similar direction. pgvector stores these vectors and compares them with the
cosine distance operator `<=>`: 0 means the same direction, 1 means unrelated. The search returns the
chunks with the smallest distance to the question. Similarity is shown as `1 - distance`.

The vector size is not written in the code. `setup_database.py` measures it on the live embedding model and
creates the column with that size. Only vectors from the configured model are compared.

### Start and stop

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

### Environment variables and secrets

| File | Content | Used by |
|---|---|---|
| `solution/.env` | `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, pool size, timeouts | the application (`config.Settings`) |
| `solution/.env.admin` | administrator and `knowledge_writer` passwords | setup, ingestion and test scripts only (`config.DatabaseSetupSettings`) |

Both files are ignored by Git and created with mode 600. `setup_database.py --credentials-only` fills
the empty passwords with random values and never overwrites an existing one. The runtime code in
`database/`, `tools/` and `answering.py` never reads `.env.admin`.

### How the agent reaches the database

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

### How permissions are enforced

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

#### Added for the assistant

The agent's SQL files live in `database/agent/`, separate from the platform migrations, and `setup_database.py` applies them by name. `004_hr_views.sql` adds the schema `hr`: views that show each user only the rows and columns their role allows. `chatbot_ro` reads these views, still not the tables. `005_conversation.sql` adds the schema `memory` and the account `chat_memory`, which can write there and nowhere else. Its password is `DB_MEMORY_PASSWORD` in `.env`. `006_team_statistics.sql` adds the five-person limit (`chatbot.enough_people`) and the view `hr.my_team_salary`, which gives a manager one number: the average salary of their own direct reports. Details and the access table: [assistant.md](assistant.md).

### Verification scripts

```bash
cd solution
.venv/bin/python scripts/check_environment.py   # Phase 1 environment
.venv/bin/python scripts/check_database.py      # PASS / FAIL / SKIP for the database, security and tools
.venv/bin/python scripts/demo_agent_tools.py    # real LLM tool selection and semantic search
```

The tests create temporary documents with the prefix `__phase2_test__/` and delete only those.

### Limitations

- With raw SQL, `chatbot_ro` could call `set_config` or `SET` and choose another identity, or change its own password with `ALTER ROLE`. Generated SQL therefore always goes through `nl2sql/guard.py`, which accepts only `SELECT` on the `hr` views and refuses these calls. Never give a tool a way around it.
- Manager and `hr_admin` rights on other people's data are not exposed yet. All three roles currently get the same three tools.
- The search is exact (no ANN index). That is fast enough for a few hundred chunks and avoids an approximate index dropping permitted results.
- Re-running the supplied `scripts/load_postgres.py` drops the tables with `CASCADE`, which removes the policies and views. Run `setup_database.py` afterwards.
- One embedding dimension per table. Changing the embedding model means re-embedding into a new table.
- The generated administrator password applies only to a new data volume. An existing volume keeps its old password.
