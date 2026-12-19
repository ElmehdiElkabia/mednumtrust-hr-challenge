#!/usr/bin/env bash
# =============================================================================
# OSIRIS database test suite (milestone M1a).
#
#   bash solution/scripts/test-database.sh            # full run, then cleanup
#   bash solution/scripts/test-database.sh --keep     # keep the test stack
#
# Safety:
#   * Uses its OWN compose project (default "osiris-test"; the name must contain
#     "test") and its own volume, with random throw-away passwords. The developer
#     stack (project "osiris") and its data are never touched.
#   * Cleanup removes only the test project's containers, network and volume.
#   * No LLM, no network access from containers, no published ports.
#
# Covers: compose config, startup, init, data integrity vs. the SQLite
# reference, baseline counts, idempotency (repeated init), `compose up` startup
# path, persistence (restart and down/up), checksum tamper detection, atomic
# rollback (existing and conflicting databases), production secret refusal,
# access matrix for the three personas, restricted tables, cross-user
# isolation, read-only generated-SQL role, missing identity, aggregate privacy.
# =============================================================================
set -Euo pipefail

SOLUTION_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$SOLUTION_DIR/.." && pwd)"
PROJECT="${OSIRIS_TEST_PROJECT:-osiris-test}"
KEEP=0
[[ "${1:-}" == "--keep" ]] && KEEP=1

[[ "$PROJECT" == *test* ]] || { echo "refusing to run: project name '$PROJECT' must contain 'test'" >&2; exit 2; }
[[ "$PROJECT" != "osiris" ]] || { echo "refusing to run against the development project" >&2; exit 2; }

PASSED=0; FAILED=0; FAILURES=()
pass() { PASSED=$((PASSED + 1)); printf '  PASS  %s\n' "$1"; }
fail() { FAILED=$((FAILED + 1)); FAILURES+=("$1"); printf '  FAIL  %s\n' "$1"; [[ -n "${2:-}" ]] && printf '%s\n' "$2" | tail -n 15 | sed 's/^/        /'; return 0; }
step() { printf '\n=== %s\n' "$1"; }

# --- Preflight -----------------------------------------------------------------
command -v docker >/dev/null || { echo "docker not found: database tests cannot run" >&2; exit 3; }
docker compose version >/dev/null 2>&1 || { echo "docker compose v2 not found" >&2; exit 3; }
docker info >/dev/null 2>&1 || { echo "docker daemon not reachable" >&2; exit 3; }
command -v python3 >/dev/null || { echo "python3 not found" >&2; exit 3; }

WORK="$(mktemp -d "${TMPDIR:-/tmp}/osiris-dbtest.XXXXXX")"
chmod 700 "$WORK"
rand() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
{
  echo "POSTGRES_DB=osiris_test"
  echo "POSTGRES_SUPERUSER=osiris_bootstrap"
  echo "POSTGRES_SUPERUSER_PASSWORD=test-$(rand)"
  echo "OSIRIS_WEB_DB_PASSWORD=test-$(rand)"
  echo "OSIRIS_AI_DB_PASSWORD=test-$(rand)"
  echo "OSIRIS_READER_DB_PASSWORD=test-$(rand)"
  echo "OSIRIS_INGESTION_DB_PASSWORD=test-$(rand)"
  echo "OSIRIS_ENVIRONMENT=test"
} >"$WORK/test.env"
chmod 600 "$WORK/test.env"
DB_NAME=osiris_test
SU=osiris_bootstrap

P() { docker compose --project-directory "$SOLUTION_DIR" -f "$SOLUTION_DIR/docker-compose.yml" --env-file "$WORK/test.env" -p "$PROJECT" "$@"; }
sql() { P exec -T db psql -X -q -At -v ON_ERROR_STOP=1 -U "$SU" -d "${2:-$DB_NAME}" -c "$1"; }
run_init() { P run --rm -T "$@" init 2>&1; }

cleanup() {
  if (( KEEP == 0 )); then
    P down -v --remove-orphans >/dev/null 2>&1 || true
  else
    echo "kept test project '$PROJECT' (remove with: docker compose -p $PROJECT down -v)"
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

# Start from a clean TEST project (never the dev one).
P down -v --remove-orphans >/dev/null 2>&1 || true

# --- 1. Compose configuration ---------------------------------------------------
step "Compose configuration"
if out="$(P config --format json 2>&1 | python3 "$SOLUTION_DIR/scripts/check_compose_config.py" 2>&1)"; then pass "$out"; else fail "compose config rules" "$out"; fi
empty_env="$WORK/empty.env"; : >"$empty_env"
if docker compose --project-directory "$SOLUTION_DIR" -f "$SOLUTION_DIR/docker-compose.yml" --env-file "$empty_env" -p "$PROJECT-defaults" config --quiet 2>/dev/null; then
  pass "compose config renders with built-in development defaults (no .env needed)"
else
  fail "compose config without .env"
fi

# --- 2. Startup and first initialization ----------------------------------------
step "Startup and first initialization"
image="$(P config --images | grep -m1 '^pgvector/')"  # web is built locally and not needed here
docker image inspect "$image" >/dev/null 2>&1 || { echo "pulling $image ..."; docker pull -q "$image" >/dev/null || { echo "cannot pull $image: database tests cannot run" >&2; exit 3; }; }
if out="$(P up -d --wait db 2>&1)"; then pass "db container healthy"; else fail "db startup" "$out"; exit 1; fi
t0=$(date +%s)
if out="$(run_init)"; then pass "first init succeeded in $(( $(date +%s) - t0 ))s"; else fail "first init" "$out"; exit 1; fi
grep -q "WARNING: development default" <<<"$out" && fail "random test passwords should not trigger the dev-default warning" || pass "no development-default warning with test passwords"

# --- 3. In-container tests (integrity, baseline, access control) ----------------
step "Data integrity and access control (inside the compose network)"
python3 "$SOLUTION_DIR/database/tests/generate_reference_checks.py" "$REPO_DIR/data/hris/mednumtrust_hr.db" >"$WORK/reference_checks.sql" 2>"$WORK/gen.log"
cat "$WORK/gen.log"
read -r EMP MGR HR < <(python3 -c "import json,sys; p=json.load(open(sys.argv[1]))['personas']['dev']; print(p['employee'], p['manager'], p['hr_admin'])" "$REPO_DIR/eval/eval_config.json")
run_db_tests() {
  P run --rm -T --no-deps \
    -v "$SOLUTION_DIR/database/tests:/osiris/tests:ro" \
    -v "$WORK:/osiris/test-input:ro" \
    -e OSIRIS_TEST_EMPLOYEE_ID="$EMP" -e OSIRIS_TEST_MANAGER_ID="$MGR" -e OSIRIS_TEST_HR_ADMIN_ID="$HR" \
    --entrypoint bash init /osiris/tests/run_all.sh 2>&1
}
out="$(run_db_tests)"; st=$?
printf '%s\n' "$out"
inner_line="$(grep -E '^(baseline|access control|reader identity|app schema|employee privacy|aggregate privacy): ' <<<"$out" | paste -sd ';' -)"
if (( st == 0 )); then pass "in-container suites: $inner_line"; else fail "in-container suites: $inner_line"; fi

# --- 4. Idempotency ------------------------------------------------------------
step "Idempotency (repeated init)"
ledger_before="$(sql "SELECT version || ':' || checksum || ':' || applied_at FROM osiris_meta.schema_migrations ORDER BY version")"
data_before="$(sql "SELECT (SELECT count(*) FROM public.employees) || '/' || (SELECT count(*) FROM public.salaries) || '/' || (SELECT count(*) FROM public.leave_requests)")"
for i in 2 3; do
  if out="$(run_init)"; then
    if grep -q "pending versioned migrations: 0; repeatable scripts: unchanged" <<<"$out"; then pass "init run $i is a no-op"; else fail "init run $i should be a no-op" "$out"; fi
  else
    fail "init run $i" "$out"
  fi
done
[[ "$(sql "SELECT version || ':' || checksum || ':' || applied_at FROM osiris_meta.schema_migrations ORDER BY version")" == "$ledger_before" ]] && pass "ledger unchanged by repeated init" || fail "ledger changed by repeated init"
[[ "$(sql "SELECT (SELECT count(*) FROM public.employees) || '/' || (SELECT count(*) FROM public.salaries) || '/' || (SELECT count(*) FROM public.leave_requests)")" == "$data_before" ]] && pass "no duplicate rows after repeated init ($data_before)" || fail "row counts changed after repeated init"

# --- 5. The documented startup command: docker compose up ------------------------
step "docker compose up (documented startup path, database services)"
# web has its own suite (scripts/test-web.sh); only db + init are started here.
if out="$(P up -d db init 2>&1)" && P wait init >/dev/null 2>&1; then
  code="$(docker inspect -f '{{.State.ExitCode}}' "$(P ps -aq init | head -n1)")"
  [[ "$code" == "0" ]] && pass "compose up: init exited 0 against the existing database" || fail "compose up: init exit code '$code'" "$(P logs init 2>&1)"
else
  fail "compose up / compose wait" "$out $(P logs init 2>&1)"
fi
bindings="$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$(P ps -q db)")"
[[ "$bindings" == "{}" || "$bindings" == "null" ]] && pass "PostgreSQL port not published on the host" || fail "PostgreSQL port is published: $bindings"

# --- 6. Persistence --------------------------------------------------------------
step "Persistence"
marker="m$(rand | cut -c1-12)"
sql "CREATE TABLE evaluation.osiris_persistence_marker (v text); INSERT INTO evaluation.osiris_persistence_marker VALUES ('$marker');" >/dev/null
P restart db >/dev/null 2>&1; P up -d --wait db >/dev/null 2>&1
[[ "$(sql "SELECT v FROM evaluation.osiris_persistence_marker")" == "$marker" ]] && pass "data survives a db container restart" || fail "data lost after restart"
P down >/dev/null 2>&1
P up -d --wait db >/dev/null 2>&1
[[ "$(sql "SELECT v FROM evaluation.osiris_persistence_marker")" == "$marker" ]] && pass "data survives compose down/up (volume kept)" || fail "data lost after down/up"
[[ "$(sql "SELECT count(*) FROM public.employees")" == "218" ]] && pass "HRIS data intact after down/up" || fail "HRIS data changed after down/up"
if out="$(run_init)" && grep -q "pending versioned migrations: 0" <<<"$out"; then pass "init after down/up keeps existing data (no re-import)"; else fail "init after down/up" "$out"; fi
sql "DROP TABLE evaluation.osiris_persistence_marker" >/dev/null

# --- 7. Safety of init on existing databases ------------------------------------
step "Init safety: tampering, atomic rollback, production secrets"
ledger_before="$(sql "SELECT version || ':' || checksum || ':' || applied_at FROM osiris_meta.schema_migrations ORDER BY version")"

# 7a. An applied migration was edited -> refuse, change nothing.
cp -a "$SOLUTION_DIR/database" "$WORK/tampered"
echo "-- edited after being applied" >>"$WORK/tampered/migrations/0110_restricted_tables.sql"
out="$(run_init -v "$WORK/tampered:/osiris/tampered:ro" -e OSIRIS_DATABASE_DIR=/osiris/tampered)"; st=$?
(( st != 0 )) && grep -q "checksum mismatch" <<<"$out" && pass "edited applied migration is rejected" || fail "checksum tamper not detected" "$out"

# 7b. A new migration fails halfway -> everything rolled back on the existing database.
cp -a "$SOLUTION_DIR/database" "$WORK/failing"
cat >"$WORK/failing/migrations/0498_test_failure.sql" <<'SQL'
CREATE TABLE evaluation.osiris_should_not_exist (id int);
CREATE OR REPLACE VIEW secure.osiris_should_not_exist AS SELECT 1 AS x;
SELECT 1 / 0;
SQL
out="$(run_init -v "$WORK/failing:/osiris/failing:ro" -e OSIRIS_DATABASE_DIR=/osiris/failing)"; st=$?
(( st != 0 )) && grep -q "rolled back" <<<"$out" && pass "failing migration stops init with a clear error" || fail "failing migration not reported" "$out"
[[ "$(sql "SELECT to_regclass('evaluation.osiris_should_not_exist') IS NULL AND to_regclass('secure.osiris_should_not_exist') IS NULL")" == "t" ]] && pass "partial migration objects rolled back" || fail "partial migration left objects behind"
[[ "$(sql "SELECT version || ':' || checksum || ':' || applied_at FROM osiris_meta.schema_migrations ORDER BY version")" == "$ledger_before" ]] && pass "ledger unchanged after failed init" || fail "ledger changed after failed init"

# 7c. Pre-existing conflicting tables in an empty database -> refuse, no partial setup.
sql "CREATE DATABASE osiris_conflict_test" postgres >/dev/null
sql "CREATE TABLE public.sites (legacy int); INSERT INTO public.sites VALUES (42);" osiris_conflict_test >/dev/null
out="$(run_init -e POSTGRES_DB=osiris_conflict_test)"; st=$?
(( st != 0 )) && grep -q "already exist" <<<"$out" && pass "init refuses to import over existing HRIS tables" || fail "conflicting database not refused" "$out"
[[ "$(sql "SELECT to_regnamespace('osiris_meta') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AND (SELECT legacy FROM public.sites) = 42" osiris_conflict_test)" == "t" ]] \
  && pass "conflicting database left exactly as it was (no ledger, no extension, data intact)" || fail "conflicting database was modified"
sql "DROP DATABASE osiris_conflict_test" postgres >/dev/null

# 7d. Production mode refuses development secrets.
out="$(run_init -e OSIRIS_ENVIRONMENT=production -e OSIRIS_WEB_DB_PASSWORD=dev-only-change-me-web)"; st=$?
(( st != 0 )) && grep -q "development default" <<<"$out" && pass "production mode refuses dev-only secrets" || fail "production secret check" "$out"
out="$(run_init -e OSIRIS_ENVIRONMENT=production -e OSIRIS_AI_DB_PASSWORD=short)"; st=$?
(( st != 0 )) && grep -q "at least 16" <<<"$out" && pass "production mode refuses short secrets" || fail "production length check" "$out"
out="$(run_init -e OSIRIS_AI_DB_PASSWORD=)"; st=$?
(( st != 0 )) && grep -q "is empty" <<<"$out" && pass "empty secret refused" || fail "empty secret check" "$out"

out="$(run_init -e OSIRIS_ENVIRONMENT=production -e OSIRIS_READER_DB_PASSWORD=dev-only-change-me-reader)"; st=$?
(( st != 0 )) && grep -q "OSIRIS_READER_DB_PASSWORD still uses" <<<"$out" && pass "production refuses default reader password" || fail "reader production secret check" "$out"
out="$(run_init -e OSIRIS_AI_DB_PASSWORD=duplicate -e OSIRIS_READER_DB_PASSWORD=duplicate)"; st=$?
(( st != 0 )) && grep -q "must be distinct" <<<"$out" && pass "reader password cannot equal trusted password" || fail "reader credential separation" "$out"

# Existing volumes used to grant the AI login SET ROLE. Exercise that upgrade.
sql "GRANT osiris_reader TO osiris_ai WITH INHERIT FALSE, SET TRUE"
if out="$(run_init)" && [[ "$(sql "SELECT pg_has_role('osiris_ai','osiris_reader','MEMBER')")" == "f" ]]; then
  pass "re-init removes legacy reader membership"
else
  fail "legacy role upgrade" "$out"
fi

# 7e. The suite still passes after all of the above (nothing was damaged).
out="$(run_db_tests)"; st=$?
(( st == 0 )) && pass "in-container suites still pass after safety tests" || fail "in-container suites after safety tests" "$out"

# --- Summary -----------------------------------------------------------------------
printf '\n========================================\n'
printf 'database tests: %d passed, %d failed\n' "$PASSED" "$FAILED"
for f in "${FAILURES[@]}"; do printf '  - %s\n' "$f"; done
(( FAILED == 0 ))
