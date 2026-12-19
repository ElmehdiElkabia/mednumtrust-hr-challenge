#!/usr/bin/env bash
# =============================================================================
# OSIRIS idempotent database initialization (run by the `init` compose service).
#
#   * Waits for PostgreSQL.
#   * Validates configuration (refuses dev-only secrets in production).
#   * Applies, in ONE transaction:
#       1. initialization/bootstrap.sql   (roles, extension, ledger; every run)
#       2. pending versioned migrations   (migrations/NNNN_name.sql; once each)
#       3. repeatable scripts             (views/*.sql then policies/*.sql;
#                                           when changed or after a migration)
#       4. initialization/verify.sql      (baseline and security checks)
#   * Any error rolls everything back: no partial initialization, no reset,
#     nothing is ever dropped automatically.
#   * An applied migration whose file changed (checksum mismatch) stops init.
# =============================================================================
set -Eeuo pipefail

DB_DIR="${OSIRIS_DATABASE_DIR:-/osiris/database}"
HRIS_DIR="/osiris/data/hris"   # fixed mount point (psql \copy cannot use variables)

export PGHOST="${PGHOST:-db}"
export PGPORT="${PGPORT:-5432}"
export PGDATABASE="${POSTGRES_DB:?POSTGRES_DB is required}"
export PGUSER="${POSTGRES_SUPERUSER:?POSTGRES_SUPERUSER is required}"
export PGPASSWORD="${POSTGRES_SUPERUSER_PASSWORD:?POSTGRES_SUPERUSER_PASSWORD is required}"
export PGAPPNAME="osiris-init"
export PGCONNECT_TIMEOUT=5

log()  { printf '%s [osiris-init] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
fail() { log "ERROR: $*"; exit 1; }
psql_value() { psql -X -q -At -v ON_ERROR_STOP=1 -c "$1"; }

# --- 1. Configuration ----------------------------------------------------------
secret_vars=(POSTGRES_SUPERUSER_PASSWORD OSIRIS_WEB_DB_PASSWORD OSIRIS_AI_DB_PASSWORD OSIRIS_READER_DB_PASSWORD OSIRIS_INGESTION_DB_PASSWORD)
for v in "${secret_vars[@]}"; do
  [[ -n "${!v:-}" ]] || fail "$v is empty"
done
for v in POSTGRES_SUPERUSER_PASSWORD OSIRIS_WEB_DB_PASSWORD OSIRIS_AI_DB_PASSWORD OSIRIS_INGESTION_DB_PASSWORD; do
  [[ "$OSIRIS_READER_DB_PASSWORD" != "${!v}" ]] || fail "OSIRIS_READER_DB_PASSWORD must be distinct from $v"
done
if [[ "${OSIRIS_ENVIRONMENT:-development}" == "production" ]]; then
  for v in "${secret_vars[@]}"; do
    value="${!v}"
    [[ "$value" != dev-only-* ]] || fail "$v still uses a development default; set a real secret for production"
    (( ${#value} >= 16 )) || fail "$v must be at least 16 characters in production"
  done
elif [[ "${POSTGRES_SUPERUSER_PASSWORD}" == dev-only-* ]]; then
  log "WARNING: development default credentials in use (OSIRIS_ENVIRONMENT=${OSIRIS_ENVIRONMENT:-development})"
fi
[[ -f "$HRIS_DIR/schema.sql" && -d "$HRIS_DIR/csv" ]] || fail "HRIS dataset not mounted at $HRIS_DIR (expected ../data/hris, read-only)"
[[ -f "$DB_DIR/initialization/bootstrap.sql" ]] || fail "database directory not mounted at $DB_DIR"

# --- 2. Wait for PostgreSQL -------------------------------------------------------
for _ in $(seq 1 60); do
  pg_isready -q && psql_value 'SELECT 1' >/dev/null 2>&1 && break
  sleep 1
done
psql_value 'SELECT 1' >/dev/null || fail "PostgreSQL is not reachable at $PGHOST:$PGPORT/$PGDATABASE"
log "connected to $PGHOST:$PGPORT/$PGDATABASE as $PGUSER ($(psql_value 'SHOW server_version'))"

# --- 3. Discover scripts and applied state -------------------------------------
declare -A applied=()
if [[ "$(psql_value "SELECT to_regclass('osiris_meta.schema_migrations') IS NOT NULL")" == "t" ]]; then
  while IFS='|' read -r version checksum; do
    [[ -n "$version" ]] && applied["$version"]="$checksum"
  done < <(psql -X -q -At -F'|' -v ON_ERROR_STOP=1 -c 'SELECT version, checksum FROM osiris_meta.schema_migrations')
fi

checksum() { sha256sum "$1" | cut -d' ' -f1; }

pending=()            # "version|file|checksum"
declare -A seen_versions=()
declare -A known_versions=()
shopt -s nullglob
for file in "$DB_DIR"/migrations/*.sql; do
  name="$(basename "$file")"
  [[ "$name" =~ ^([0-9]{4})_[a-z0-9_]+\.sql$ ]] || fail "invalid migration file name: $name (expected NNNN_lower_snake.sql)"
  version="${BASH_REMATCH[1]}"
  [[ -z "${seen_versions[$version]:-}" ]] || fail "duplicate migration version $version ($name and ${seen_versions[$version]})"
  seen_versions["$version"]="$name"
  known_versions["$version"]=1
  sum="$(checksum "$file")"
  if [[ -n "${applied[$version]:-}" ]]; then
    [[ "${applied[$version]}" == "$sum" ]] || fail "checksum mismatch for applied migration $name: applied migrations must never be edited; add a new migration instead"
  else
    pending+=("$version|$file|$sum")
  fi
done
for version in "${!applied[@]}"; do
  [[ "$version" == R:* || -n "${known_versions[$version]:-}" ]] || fail "migration $version is recorded in the ledger but its file is missing"
done

repeatables=()        # "key|file|checksum"
repeatables_changed=0
for dir in views policies; do
  for file in "$DB_DIR/$dir"/*.sql; do
    name="$(basename "$file")"
    [[ "$name" =~ ^[0-9]{3}_[a-z0-9_]+\.sql$ ]] || fail "invalid repeatable file name: $dir/$name (expected NNN_lower_snake.sql)"
    key="R:$dir/$name"
    sum="$(checksum "$file")"
    repeatables+=("$key|$file|$sum")
    [[ "${applied[$key]:-}" == "$sum" ]] || repeatables_changed=1
  done
done

apply_repeatables=0
(( ${#pending[@]} > 0 || repeatables_changed == 1 )) && apply_repeatables=1
log "pending versioned migrations: ${#pending[@]}; repeatable scripts: $([[ $apply_repeatables == 1 ]] && echo "re-apply ${#repeatables[@]}" || echo unchanged)"

# --- 4. Build the single-transaction plan ---------------------------------------
plan="$(mktemp /tmp/osiris-init-plan.XXXXXX)"
trap 'rm -f "$plan"' EXIT
{
  echo '\set ON_ERROR_STOP on'
  echo '\getenv osiris_web_password OSIRIS_WEB_DB_PASSWORD'
  echo '\getenv osiris_ai_password OSIRIS_AI_DB_PASSWORD'
  echo '\getenv osiris_reader_password OSIRIS_READER_DB_PASSWORD'
  echo '\getenv osiris_ingestion_password OSIRIS_INGESTION_DB_PASSWORD'
  echo 'BEGIN;'
  echo "SELECT pg_advisory_xact_lock(hashtext('osiris-init')) \\g /dev/null"
  echo "\\i $DB_DIR/initialization/bootstrap.sql"
  for entry in "${pending[@]}"; do
    IFS='|' read -r version file sum <<<"$entry"
    name="$(basename "$file")"
    echo "\\echo '[osiris-init] applying migration $name'"
    echo 'SET LOCAL ROLE osiris_admin;'
    echo "\\i $file"
    echo 'RESET ROLE;'
    echo 'RESET search_path;'
    echo "INSERT INTO osiris_meta.schema_migrations (version, kind, script, checksum) VALUES ('$version', 'versioned', 'migrations/$name', '$sum');"
  done
  if (( apply_repeatables == 1 )); then
    for entry in "${repeatables[@]}"; do
      IFS='|' read -r key file sum <<<"$entry"
      echo "\\echo '[osiris-init] applying repeatable ${key#R:}'"
      echo 'SET LOCAL ROLE osiris_admin;'
      echo "\\i $file"
      echo 'RESET ROLE;'
      echo 'RESET search_path;'
      echo "INSERT INTO osiris_meta.schema_migrations (version, kind, script, checksum) VALUES ('$key', 'repeatable', '${key#R:}', '$sum')"
      echo "  ON CONFLICT (version) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now(), applied_by = current_user;"
    done
  fi
  echo "\\i $DB_DIR/initialization/verify.sql"
  echo 'COMMIT;'
} >"$plan"

# --- 5. Execute --------------------------------------------------------------------
if ! psql -X -q -v ON_ERROR_STOP=1 -f "$plan"; then
  fail "initialization failed; the transaction was rolled back and the database is unchanged"
fi
log "initialization complete: ${#pending[@]} migration(s) applied, ledger has $(psql_value 'SELECT count(*) FROM osiris_meta.schema_migrations') entr(y/ies)"
