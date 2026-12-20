#!/usr/bin/env bash
# Original HRIS data integrity, baseline counts and migration ledger.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

section "Baseline counts (reference date 2026-12-01)"
check_count() { expect_eq "$1" "$2" "$(super_val "$3")"; }
check_count "total employees"            218 "SELECT count(*) FROM public.employees"
check_count "currently employed (R1)"    195 "SELECT count(*) FROM public.employees WHERE termination_date IS NULL"
check_count "status active"              190 "SELECT count(*) FROM public.employees WHERE status = 'active'"
check_count "status on_leave"              5 "SELECT count(*) FROM public.employees WHERE status = 'on_leave'"
check_count "status terminated"           23 "SELECT count(*) FROM public.employees WHERE status = 'terminated'"
check_count "salary records"             832 "SELECT count(*) FROM public.salaries"
check_count "departments"                 10 "SELECT count(*) FROM public.departments"
check_count "sites"                        3 "SELECT count(*) FROM public.sites"
check_count "job positions"               39 "SELECT count(*) FROM public.job_positions"
check_count "salary grades"                8 "SELECT count(*) FROM public.salary_grid"

section "Core schema preserved"
expect_eq "16 core tables in public" 16 "$(super_val "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")"
expected_fk="$(grep -c 'REFERENCES' /osiris/data/hris/schema.sql)"
expect_eq "foreign keys match schema.sql ($expected_fk)" "$expected_fk" \
  "$(super_val "SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public' AND c.contype = 'f'")"
expect_eq "16 primary keys" 16 \
  "$(super_val "SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public' AND c.contype = 'p'")"
expect_eq "employees.hire_date is DATE" "date" \
  "$(super_val "SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'employees' AND column_name = 'hire_date'")"
expect_eq "employees.fte is NUMERIC(3,2)" "numeric(3,2)" \
  "$(super_val "SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'public.employees'::regclass AND attname = 'fte'")"
expect_eq "core tables owned by osiris_admin" 16 \
  "$(super_val "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tableowner = 'osiris_admin'")"
expect_eq "NULL termination_date imported as NULL (not empty string)" 195 \
  "$(super_val "SELECT count(*) FROM public.employees WHERE termination_date IS NULL")"
expect_eq "pgvector installed in schema extensions" "extensions" \
  "$(super_val "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector'")"
expect_eq "vector type usable" "3" "$(super_val "SELECT extensions.vector_dims('[1,2,3]'::extensions.vector)")"
expect_eq "OSIRIS schemas exist" 9 \
  "$(super_val "SELECT count(*) FROM pg_namespace WHERE nspname IN ('app','secure','secure_internal','knowledge','nl2sql','learning','monitoring','evaluation','osiris_meta')")"

section "Reference comparison with data/hris/mednumtrust_hr.db"
if [[ -f /osiris/test-input/reference_checks.sql ]]; then
  out="$(sql_as super </osiris/test-input/reference_checks.sql)"; st=$?
  n_checks="$(grep -c "^  ('" /osiris/test-input/reference_checks.sql)"
  if [[ $st -eq 0 && -z "$out" ]]; then ok "all $n_checks column-level checks match the SQLite reference"
  else nok "column-level reference checks" "failed: $(echo "$out" | tr '\n' ' ')"; fi
else
  nok "reference checks file missing (/osiris/test-input/reference_checks.sql)"
fi

section "Migration ledger"
n_files="$(ls /osiris/database/migrations/*.sql | wc -l)"
expect_eq "every versioned migration recorded once" "$n_files" \
  "$(super_val "SELECT count(*) FROM osiris_meta.schema_migrations WHERE kind = 'versioned'")"
n_rep="$(ls /osiris/database/views/*.sql /osiris/database/policies/*.sql | wc -l)"
expect_eq "every repeatable script recorded" "$n_rep" \
  "$(super_val "SELECT count(*) FROM osiris_meta.schema_migrations WHERE kind = 'repeatable'")"
mismatch=0
for f in /osiris/database/migrations/*.sql; do
  v="$(basename "$f" | cut -c1-4)"; sum="$(sha256sum "$f" | cut -d' ' -f1)"
  [[ "$(super_val "SELECT checksum FROM osiris_meta.schema_migrations WHERE version = '$v'")" == "$sum" ]] || mismatch=1
done
expect_eq "ledger checksums match migration files" 0 "$mismatch"

summary "baseline"
