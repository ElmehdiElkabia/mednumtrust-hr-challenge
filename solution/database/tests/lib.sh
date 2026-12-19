#!/usr/bin/env bash
# Shared helpers for OSIRIS database tests. Sourced by test_*.sh.
# Runs inside the `init` container image (has psql) on the test project network.
# Credentials come from the environment of that container (test-only values).

PASS=0
FAIL=0

export PGHOST="${PGHOST:-db}" PGPORT="${PGPORT:-5432}" PGDATABASE="${POSTGRES_DB:?}" PGCONNECT_TIMEOUT=5

_login_user() {
  case "$1" in
    super) printf '%s' "$POSTGRES_SUPERUSER" ;;
    *)     printf '%s' "$1" ;;
  esac
}
_login_password() {
  case "$1" in
    super)            printf '%s' "$POSTGRES_SUPERUSER_PASSWORD" ;;
    osiris_web)       printf '%s' "$OSIRIS_WEB_DB_PASSWORD" ;;
    osiris_ai)        printf '%s' "$OSIRIS_AI_DB_PASSWORD" ;;
    osiris_ingestion) printf '%s' "$OSIRIS_INGESTION_DB_PASSWORD" ;;
    *)                printf '' ;;
  esac
}

# sql_as LOGIN <<<"SQL"   -> stdout+stderr of psql, exit status of psql
sql_as() {
  local login="$1"
  PGUSER="$(_login_user "$login")" PGPASSWORD="$(_login_password "$login")" \
    psql -X -q -At -v ON_ERROR_STOP=1 -f - 2>&1
}

# super_val "SQL" -> single value computed with full access (expectations)
super_val() { sql_as super <<<"$1"; }

# as_identity LOGIN EMPLOYEE_ID ROLE "SQL"
#   trusted service path: osiris_web / osiris_ai with a signed identity
as_identity() {
  sql_as "$1" <<SQL
BEGIN;
SELECT secure.set_identity($2, '$3') \\g /dev/null
$4
ROLLBACK;
SQL
}

# as_reader EMPLOYEE_ID ROLE "SQL"
#   generated-SQL path exactly as apps/agents must run it:
#   login osiris_ai -> read-only transaction -> identity -> SET LOCAL ROLE osiris_reader
as_reader() {
  sql_as osiris_ai <<SQL
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT secure.set_identity($1, '$2') \\g /dev/null
SET LOCAL ROLE osiris_reader;
SET LOCAL search_path = secure;
$3
ROLLBACK;
SQL
}

# as_reader_rw EMPLOYEE_ID ROLE "SQL"
#   same as as_reader but WITHOUT the read-only transaction: proves that
#   privileges alone block writes even if the executor forgot READ ONLY.
as_reader_rw() {
  sql_as osiris_ai <<SQL
BEGIN;
SELECT secure.set_identity($1, '$2') \\g /dev/null
SET LOCAL ROLE osiris_reader;
SET LOCAL search_path = secure;
$3
ROLLBACK;
SQL
}

# as_reader_no_identity "SQL"
as_reader_no_identity() {
  sql_as osiris_ai <<SQL
BEGIN READ ONLY;
SET LOCAL ROLE osiris_reader;
SET LOCAL search_path = secure;
$1
ROLLBACK;
SQL
}

ok()   { PASS=$((PASS + 1)); printf '  ok    %s\n' "$1"; }
nok()  { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; [[ -n "${2:-}" ]] && printf '        %s\n' "${2:0:400}"; return 0; }

expect_eq() { # label expected actual
  if [[ "$3" == "$2" ]]; then ok "$1"; else nok "$1" "expected [$2] got [$3]"; fi
}
expect_true() { # label condition-output ("t")
  if [[ "$2" == "t" ]]; then ok "$1"; else nok "$1" "got [$2]"; fi
}
expect_error() { # label output status [extended-regex]
  local pattern="${4:-permission denied}"
  if [[ "$3" -ne 0 ]] && grep -Eq -- "$pattern" <<<"$2"; then ok "$1"; else nok "$1" "status=$3 output=$2"; fi
}

section() { printf '\n== %s\n' "$1"; }

summary() {
  printf '\n%s: %d passed, %d failed\n' "${1:-tests}" "$PASS" "$FAIL"
  [[ "$FAIL" -eq 0 ]]
}
