# OSIRIS database (milestone M1a)

PostgreSQL 16 + pgvector 0.8.1, pinned by digest. The `init` compose service
initializes it idempotently. The original challenge files are read in place
through read-only mounts and are never copied or modified.

## Startup

```bash
cd solution
docker compose up -d       # db becomes healthy, then init runs once and exits 0
docker compose logs init   # "initialization complete: ..."
```

Development defaults are built into `docker-compose.yml`, so no `.env` file is
needed. To override them, copy `.env.example` to `.env`. When
`OSIRIS_ENVIRONMENT=production`, init refuses any `dev-only-*` value and any
secret shorter than 16 characters.

The PostgreSQL port is **not published**. To get a SQL shell for debugging:
`docker compose exec db psql -U osiris_bootstrap -d mednumtrust`.

## Initialization model

| Step | What | When |
|---|---|---|
| `initialization/bootstrap.sql` | roles, role settings, `vector` extension (schema `extensions`), revokes, ledger table | every run (idempotent) |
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

## Schemas

| Schema | Owner | Purpose | Access |
|---|---|---|---|
| `public` | osiris_admin | the original 16 HRIS tables, unchanged (types, keys, data) | no runtime role |
| `secure` | osiris_admin | protected views with the same names and columns as the HRIS tables, plus `team_salary_summary` and `set_identity()` | web, ai, reader (SELECT) |
| `secure_internal` | osiris_admin | identity key, identity and scope helpers | nobody |
| `app` | osiris_admin | conversations, messages, preferences, feedback (M1b+) | web read/write |
| `knowledge` | osiris_admin | document chunks and embeddings (Dev 2) | ingestion read/write; ai, web read |
| `nl2sql` | osiris_admin | glossary, examples, schema docs (Dev 2) | ingestion read/write; ai read |
| `learning` | osiris_admin | rules learned from feedback (Dev 2) | ai read/write; web read |
| `monitoring` | osiris_admin | request logs and metrics, without raw PII | web read/write |
| `evaluation` | osiris_admin | benchmark runs | web read/write |
| `extensions` | superuser | pgvector | web, ai, ingestion (USAGE) |

## Roles

| Role | Login | Use |
|---|---|---|
| `osiris_bootstrap` | yes (superuser) | init only; never used by applications |
| `osiris_admin` | no | owns every object; migrations run as this role |
| `osiris_web` | yes | Next.js backend: app/monitoring/evaluation, `secure` with a signed identity |
| `osiris_ai` | yes | FastAPI: `secure` with a signed identity; may `SET LOCAL ROLE osiris_reader` |
| `osiris_reader` | no | runs generated SQL: `SELECT` on `secure` only, no functions, no writes |
| `osiris_ingestion` | yes | ingestion jobs: writes `knowledge` and `nl2sql`, no HR data |

Runtime roles are created with `NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOINHERIT`
and have connection limits and statement timeouts. They own no objects.

## Identity and access matrix

The access rules follow `data/nl2sql_seed/business_rules.md` R11 and README §3.

1. The service validates the caller and calls `SELECT secure.set_identity(<employee_id>, '<role>')`
   **inside a transaction**. Only `osiris_web` and `osiris_ai` can call this function.
2. The function checks that the employee exists and that the role is one of
   `employee`, `manager`, `hr_admin`. It stores the identity in transaction-local
   settings, signed with an HMAC-style sha256 over a secret only `osiris_admin`
   can read, bound to the transaction timestamp. The identity cannot be changed
   later in the same transaction, and it disappears at COMMIT or ROLLBACK.
3. The `secure` views recompute the signature. A missing, forged, or replayed
   identity therefore sees **0 rows** (fail closed). `set_config()` and
   `UPDATE pg_settings` are revoked from PUBLIC.

| View | employee | manager | hr_admin |
|---|---|---|---|
| sites, departments, job_positions, salary_grid, leave_types, trainings, job_postings, applications | all rows | all | all |
| employees (directory) | all rows; `birth_date` and `termination_reason` only for self | same as employee | all |
| salaries | own rows | own rows | all |
| leave_requests, leave_balances, training_enrollments, performance_reviews | own rows | self plus direct and indirect reports | all |
| team_salary_summary | none | own team (`direct_reports` or `all_reports`); average only when at least 5 people (otherwise `suppressed`); no min or max | own team, same rules; for org-wide analytics, query `secure.salaries` |
| employee_private, app_config | **no view; RLS forced with no policy; denied to every runtime role** | | |

Salary data for a manager's team is available **only** as an aggregate through
`team_salary_summary`. `secure.salaries` does not show team members' individual rows.

## Running generated SQL (required pattern for apps/agents)

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT secure.set_identity($1, $2);      -- bound parameters from the authenticated user
SET LOCAL ROLE osiris_reader;
SET LOCAL search_path = secure;          -- gold SQL like "FROM employees" runs unchanged
<validated generated SELECT>
ROLLBACK;
```

`database/tests/test_access_control.sh` checks all of the following. After
`SET LOCAL ROLE osiris_reader`, generated SQL cannot:

- call `set_identity` or `set_config`
- update `pg_settings`
- read `public.*` or `secure_internal.*`
- write anything, create tables or temporary tables
- switch the transaction to read-write

## What the database does NOT enforce (application responsibilities)

Data-layer controls are only one layer. Security is not complete until the
following rules are enforced in the services and tested end to end:

- **Directory columns:** every role can see `status`, `department_id`,
  `position_id`, `hire_date`, `manager_id`, `gender`, `contract_type` and
  `fte` for all employees, because the README makes org-level headcount
  questions open to everyone. The SQL validator must allow these columns only
  in aggregates, and apply k ≥ 5 to groups such as gender, age or contract
  breakdowns per small team. It must refuse per-person listings of other
  employees' sensitive attributes. The output filter must also redact them.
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

## Tests

```bash
bash solution/scripts/test-database.sh     # isolated project "osiris-test"; never touches the dev stack
```

See `solution/README.md` for the full list of what the suite covers.
