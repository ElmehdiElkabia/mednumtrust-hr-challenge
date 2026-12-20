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
    osiris_reader)    printf '%s' "$OSIRIS_READER_DB_PASSWORD" ;;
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

# Keep the reader session open while a second psql, logged in as osiris_ai,
# signs its transaction ID. Only test fixtures supply the ID and role here.
reader_authorization() {
  cat <<SQL
SELECT pg_current_xact_id() AS xid \gset
\setenv READER_XID :xid
\set signature \`PGUSER=osiris_ai PGPASSWORD="\$OSIRIS_AI_DB_PASSWORD" psql -XqAt -v ON_ERROR_STOP=1 -c "BEGIN; SELECT secure.set_identity($1, '$2'); SELECT secure.reader_signature('\$READER_XID');" | tail -n 1\`
SQL
}

reader_setup() {
  cat <<SQL
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL search_path = secure;
$(reader_authorization "$1" "$2")
SELECT secure.bind_reader_identity($1, '$2', :'signature') \g /dev/null
SQL
}

# as_reader EMPLOYEE_ID ROLE "SQL"
as_reader() {
  sql_as osiris_reader <<SQL
$(reader_setup "$1" "$2")
$3
ROLLBACK;
SQL
}

# Explicitly disable the default read-only mode to test ACLs independently.
# Authorization cannot be bound in this mode.
as_reader_rw() {
  sql_as osiris_reader <<<"BEGIN READ WRITE; $1 ROLLBACK;"
}

as_reader_no_identity() {
  sql_as osiris_reader <<<"BEGIN READ ONLY; $1 ROLLBACK;"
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
