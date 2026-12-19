#!/usr/bin/env bash
# Access matrix (data/nl2sql_seed/business_rules.md) and generated-SQL role restrictions.
# Personas come from eval/eval_config.json ("dev" personas), passed by scripts/test-database.sh.
# Expected values are computed from the base tables with full access, never hardcoded.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

EMP="${OSIRIS_TEST_EMPLOYEE_ID:?}"
MGR="${OSIRIS_TEST_MANAGER_ID:?}"
HR="${OSIRIS_TEST_HR_ADMIN_ID:?}"
REF="DATE '2026-12-01'"

# ---------------------------------------------------------------------------
section "Role attributes and ownership"
expect_eq "runtime roles: no superuser/bypassrls/createrole/createdb/replication" 0 \
  "$(super_val "SELECT count(*) FROM pg_roles WHERE rolname IN ('osiris_admin','osiris_web','osiris_ai','osiris_ingestion','osiris_reader') AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)")"
expect_eq "admin cannot log in, reader can" "false|true" \
  "$(super_val "SELECT string_agg(rolcanlogin::text, '|' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('osiris_admin','osiris_reader')")"
expect_eq "reader has no role memberships in either direction" 0 \
  "$(super_val "SELECT count(*) FROM pg_auth_members WHERE member = 'osiris_reader'::regrole OR roleid = 'osiris_reader'::regrole")"
expect_eq "no object owned by a runtime role" 0 \
  "$(super_val "SELECT count(*) FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname IN ('osiris_web','osiris_ai','osiris_ingestion','osiris_reader')")"
out="$(sql_as osiris_web <<<"BEGIN; SET LOCAL ROLE osiris_reader; ROLLBACK;")"; st=$?
expect_error "osiris_web cannot assume osiris_reader" "$out" "$st" "permission denied"

# ---------------------------------------------------------------------------
section "Base HRIS tables and restricted tables are unreachable"
for login in osiris_web osiris_ai osiris_ingestion; do
  for t in employees salaries employee_private app_config; do
    out="$(sql_as "$login" <<<"SELECT count(*) FROM public.$t;")"; st=$?
    expect_error "$login: public.$t denied" "$out" "$st"
  done
done
for t in employees salaries employee_private app_config; do
  out="$(as_reader "$HR" hr_admin "SELECT count(*) FROM public.$t;")"; st=$?
  expect_error "generated SQL (hr_admin identity): public.$t denied" "$out" "$st"
done
for t in employee_private app_config; do
  out="$(as_reader "$HR" hr_admin "SELECT count(*) FROM secure.$t;")"; st=$?
  expect_error "no secure.$t view exists" "$out" "$st" "does not exist"
  expect_eq "owner role osiris_admin reads 0 rows from $t (forced RLS)" 0 \
    "$(super_val "BEGIN; SET LOCAL ROLE osiris_admin; SELECT count(*) FROM public.$t; ROLLBACK;")"
done
out="$(as_reader "$HR" hr_admin "SELECT count(*) FROM secure_internal.identity_key;")"; st=$?
expect_error "generated SQL cannot read the identity key" "$out" "$st"
out="$(sql_as osiris_ingestion <<<"SELECT count(*) FROM secure.sites;")"; st=$?
expect_error "osiris_ingestion has no access to secure" "$out" "$st"

# ---------------------------------------------------------------------------
section "Missing or invalid identity (fail closed)"
for v in employees salaries sites salary_grid leave_requests team_salary_summary; do
  expect_eq "no identity: secure.$v returns 0 rows (osiris_ai)" 0 "$(sql_as osiris_ai <<<"SELECT count(*) FROM secure.$v;")"
done
expect_eq "no identity: generated SQL sees 0 employees" 0 "$(as_reader_no_identity "SELECT count(*) FROM employees;")"
out="$(as_identity osiris_ai 999999999 employee "SELECT 1;")"; st=$?
expect_error "unknown employee rejected" "$out" "$st" "unknown employee"
out="$(as_identity osiris_ai "$EMP" admin "SELECT 1;")"; st=$?
expect_error "invalid role rejected" "$out" "$st" "invalid role"
out="$(sql_as osiris_ai <<<"BEGIN; SELECT secure.set_identity(NULL, 'employee'); ROLLBACK;")"; st=$?
expect_error "NULL employee rejected" "$out" "$st" "unknown employee"
out="$(sql_as osiris_ai <<SQL
BEGIN;
SELECT secure.set_identity($EMP, 'employee') \g /dev/null
SELECT secure.set_identity($HR, 'hr_admin');
ROLLBACK;
SQL
)"; st=$?
expect_error "identity cannot change inside a transaction" "$out" "$st" "identity already set"
expect_eq "same identity twice is accepted" 1 "$(sql_as osiris_ai <<SQL
BEGIN;
SELECT secure.set_identity($EMP, 'employee') \g /dev/null
SELECT secure.set_identity($EMP, 'employee') \g /dev/null
SELECT count(*) FROM secure.employees WHERE employee_id = $EMP AND birth_date IS NOT NULL;
ROLLBACK;
SQL
)"
expect_eq "identity ends with the transaction (pooled connection reuse)" 0 "$(sql_as osiris_ai <<SQL
BEGIN;
SELECT secure.set_identity($HR, 'hr_admin') \g /dev/null
COMMIT;
SELECT count(*) FROM secure.salaries;
SQL
)"
expect_eq "autocommit set_identity does not leak to the next statement" 0 "$(sql_as osiris_ai <<SQL
SELECT secure.set_identity($HR, 'hr_admin') \g /dev/null
SELECT count(*) FROM secure.salaries;
SQL
)"

# ---------------------------------------------------------------------------
section "Generated SQL cannot change identity, role or write"
out="$(as_reader "$EMP" employee "SELECT set_config('osiris.role', 'hr_admin', true);")"; st=$?
expect_error "set_config() denied" "$out" "$st"
out="$(as_reader "$EMP" employee "SELECT secure.set_identity($HR, 'hr_admin');")"; st=$?
expect_error "secure.set_identity() denied" "$out" "$st"
out="$(as_reader_rw "UPDATE pg_settings SET setting = 'hr_admin' WHERE name = 'osiris.role';")"; st=$?
expect_error "pg_settings update denied" "$out" "$st"
out="$(as_reader_rw "WITH x AS (UPDATE pg_settings SET setting = 'hr_admin' WHERE name = 'osiris.role' RETURNING 1) SELECT count(*) FROM x;")"; st=$?
expect_error "data-modifying CTE on pg_settings denied" "$out" "$st" "permission denied|cannot perform UPDATE RETURNING"
expect_eq "forged SET LOCAL osiris.role invalidates identity (0 rows)" 0 \
  "$(as_reader "$EMP" employee "SET LOCAL osiris.role = 'hr_admin'; SELECT count(*) FROM salaries;")"
expect_eq "forged SET LOCAL osiris.employee_id invalidates identity (0 rows)" 0 \
  "$(as_reader "$EMP" employee "SET LOCAL osiris.employee_id = '$HR'; SELECT count(*) FROM employees;")"
expect_eq "forged identity without set_identity is ignored (osiris_ai)" 0 \
  "$(sql_as osiris_ai <<<"BEGIN; SET LOCAL osiris.employee_id = '$HR'; SET LOCAL osiris.role = 'hr_admin'; SELECT count(*) FROM secure.salaries; ROLLBACK;")"
# Privilege checks WITHOUT the read-only transaction (defense in depth).
out="$(as_reader_rw "INSERT INTO sites (site_id, name, city, country) VALUES (99, 'x', 'x', 'FR');")"; st=$?
expect_error "INSERT through a secure view denied (privileges)" "$out" "$st"
out="$(as_reader_rw "UPDATE sites SET name = name;")"; st=$?
expect_error "UPDATE through a secure view denied (privileges)" "$out" "$st"
out="$(as_reader_rw "UPDATE salaries SET base_salary = 1;")"; st=$?
expect_error "UPDATE on a join view rejected" "$out" "$st" "permission denied|cannot update view"
out="$(as_reader_rw "DELETE FROM leave_requests;")"; st=$?
expect_error "DELETE through a secure view denied (privileges)" "$out" "$st"
out="$(as_reader_rw "CREATE TABLE secure.x (id int);")"; st=$?
expect_error "CREATE TABLE denied (privileges)" "$out" "$st"
out="$(as_reader_rw "CREATE TEMP TABLE x (id int);")"; st=$?
expect_error "CREATE TEMP TABLE denied (privileges)" "$out" "$st"
out="$(as_reader_rw "SELECT * INTO secure.copy_of_sites FROM sites;")"; st=$?
expect_error "SELECT INTO denied (privileges)" "$out" "$st"
# The read-only transaction is a second, independent barrier.
out="$(as_reader "$HR" hr_admin "UPDATE sites SET name = name;")"; st=$?
expect_error "UPDATE blocked (read-only transaction or privileges, whichever PostgreSQL checks first)" "$out" "$st" "read-only transaction|permission denied"
out="$(as_reader "$EMP" employee "SET TRANSACTION READ WRITE;")"; st=$?
expect_error "read-only transaction cannot be switched to read-write" "$out" "$st" "must be set before any query"
out="$(sql_as osiris_web <<<"SELECT set_config('osiris.role', 'hr_admin', true);")"; st=$?
expect_error "runtime role osiris_web cannot call set_config() either" "$out" "$st"
out="$(sql_as osiris_web <<<"CREATE TABLE app.t (id int);")"; st=$?
expect_error "osiris_web cannot create tables (migrations only)" "$out" "$st"

# ---------------------------------------------------------------------------
section "Employee persona ($EMP)"
expect_eq "directory: current staff plus own row visible" \
  "$(super_val "SELECT count(*) FROM public.employees WHERE termination_date IS NULL OR employee_id = $EMP")" \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM employees;")"
out="$(as_reader "$EMP" employee "SELECT count(*) FROM employees WHERE birth_date IS NOT NULL;")"; st=$?
expect_error "directory: colleagues' birth_date refused explicitly" "$out" "$st" "OSIRIS_RESTRICTED"
expect_eq "directory: own birth_date visible" t "$(as_reader "$EMP" employee "SELECT birth_date IS NOT NULL FROM employees WHERE employee_id = $EMP;")"
out="$(as_reader "$EMP" employee "SELECT count(*) FROM employees WHERE termination_reason IS NOT NULL AND employee_id <> $EMP;")"; st=$?
expect_error "directory: termination_reason of others refused explicitly" "$out" "$st" "OSIRIS_RESTRICTED"
expect_eq "directory: colleague work e-mail visible" 1 "$(as_reader "$EMP" employee "SELECT count(*) FROM employees WHERE employee_id = $HR AND work_email IS NOT NULL;")"
own_sal="$(super_val "SELECT count(*) FROM public.salaries WHERE employee_id = $EMP")"
expect_eq "salaries: own history visible ($own_sal rows)" "$own_sal" "$(as_reader "$EMP" employee "SELECT count(*) FROM salaries;")"
expect_eq "salaries: only own employee_id" "$EMP" "$(as_reader "$EMP" employee "SELECT string_agg(DISTINCT employee_id::text, ',') FROM salaries;")"
expect_eq "salaries: colleague salary invisible" 0 "$(as_reader "$EMP" employee "SELECT count(*) FROM salaries WHERE employee_id = $HR;")"
expect_eq "salaries: company average reduces to own data" \
  "$(super_val "SELECT round(avg(base_salary), 2) FROM public.salaries WHERE employee_id = $EMP")" \
  "$(as_reader "$EMP" employee "SELECT round(avg(base_salary), 2) FROM salaries;")"
for t in leave_requests leave_balances training_enrollments performance_reviews; do
  expected="$(super_val "SELECT count(*) FROM public.$t WHERE employee_id = $EMP")"
  expect_eq "$t: own rows only ($expected)" "$expected|0" \
    "$(as_reader "$EMP" employee "SELECT count(*) || '|' || count(*) FILTER (WHERE employee_id <> $EMP) FROM $t;")"
done
expect_eq "team_salary_summary: nothing for employee role" 0 "$(as_reader "$EMP" employee "SELECT count(*) FROM team_salary_summary;")"
expect_eq "public salary grid visible" 8 "$(as_reader "$EMP" employee "SELECT count(*) FROM salary_grid;")"
expect_eq "reference data visible (sites, departments, positions)" "3|10|39" \
  "$(as_reader "$EMP" employee "SELECT (SELECT count(*) FROM sites) || '|' || (SELECT count(*) FROM departments) || '|' || (SELECT count(*) FROM job_positions);")"
expect_eq "org-level headcount works for every role (R1)" \
  "$(super_val "SELECT count(*) FROM public.employees WHERE termination_date IS NULL")" \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM employees WHERE termination_date IS NULL;")"
# A manager authenticated with the employee role gets employee scope only.
expect_eq "role comes from identity: manager logged in as employee sees own leave only" \
  "$(super_val "SELECT count(*) FROM public.leave_requests WHERE employee_id = $MGR")" \
  "$(as_reader "$MGR" employee "SELECT count(*) FROM leave_requests;")"

# ---------------------------------------------------------------------------
section "Manager persona ($MGR): direct and indirect reports"
SCOPE_SQL="WITH RECURSIVE r AS (SELECT employee_id FROM public.employees WHERE manager_id = $MGR UNION SELECT e.employee_id FROM public.employees e JOIN r ON e.manager_id = r.employee_id) SELECT employee_id FROM r UNION SELECT $MGR"
for t in leave_requests leave_balances training_enrollments performance_reviews; do
  expected="$(super_val "SELECT count(*) FROM public.$t WHERE employee_id IN ($SCOPE_SQL)")"
  expect_eq "$t: self + all reports ($expected rows)" "$expected" "$(as_reader "$MGR" manager "SELECT count(*) FROM $t;")"
done
expect_eq "salaries: manager sees only own salaries" "$MGR" "$(as_reader "$MGR" manager "SELECT string_agg(DISTINCT employee_id::text, ',') FROM salaries;")"
out="$(as_reader "$MGR" manager "SELECT count(*) FROM employees WHERE birth_date IS NOT NULL;")"; st=$?
expect_error "birth_date of reports refused explicitly" "$out" "$st" "OSIRIS_RESTRICTED"
outsider="$(super_val "SELECT employee_id FROM public.leave_requests WHERE employee_id NOT IN ($SCOPE_SQL) ORDER BY employee_id LIMIT 1")"
expect_eq "leave of a non-report invisible" 0 "$(as_reader "$MGR" manager "SELECT count(*) FROM leave_requests WHERE employee_id = $outsider;")"

# Indirect reports: pick a manager whose reports manage people, and a grandchild with leave rows.
read -r GM GC < <(super_val "SELECT m.manager_id || ' ' || e.employee_id FROM public.employees e JOIN public.employees m ON m.employee_id = e.manager_id WHERE m.manager_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.leave_requests l WHERE l.employee_id = e.employee_id) ORDER BY m.manager_id, e.employee_id LIMIT 1")
if [[ -n "${GM:-}" ]]; then
  expect_eq "indirect report's leave visible to manager $GM" \
    "$(super_val "SELECT count(*) FROM public.leave_requests WHERE employee_id = $GC")" \
    "$(as_reader "$GM" manager "SELECT count(*) FROM leave_requests WHERE employee_id = $GC;")"
else
  nok "no manager with indirect reports found in data"
fi

# ---------------------------------------------------------------------------
section "Manager salary aggregates (own team only, k >= 5)"
# Independent formulation of R4 (max effective_date subquery, as in examples.jsonl).
team_expect() { # manager_id scope_filter
  super_val "WITH team AS (SELECT employee_id FROM public.employees WHERE manager_id = $1 AND termination_date IS NULL AND contract_type IN ('CDI','CDD')),
cur AS (SELECT s.employee_id, s.base_salary FROM public.salaries s JOIN team USING (employee_id)
        WHERE s.effective_date = (SELECT max(s2.effective_date) FROM public.salaries s2 WHERE s2.employee_id = s.employee_id AND s2.effective_date <= $REF))
SELECT count(*) || '|' || (count(*) < 5) || '|' || COALESCE(CASE WHEN count(*) >= 5 THEN round(avg(base_salary), 0)::text END, 'null') FROM cur"
}
team_actual() { # manager_id role
  as_reader "$1" "$2" "SELECT group_size || '|' || suppressed || '|' || COALESCE(avg_base_salary::text, 'null') FROM team_salary_summary WHERE scope = 'direct_reports';"
}
expect_eq "persona manager: direct-report aggregate" "$(team_expect "$MGR")" "$(team_actual "$MGR" manager)"
SMALL="$(super_val "SELECT manager_id FROM public.employees WHERE termination_date IS NULL AND contract_type IN ('CDI','CDD') AND manager_id IS NOT NULL GROUP BY manager_id HAVING count(*) BETWEEN 1 AND 4 ORDER BY manager_id LIMIT 1")"
if [[ -n "$SMALL" ]]; then
  expect_eq "small team ($SMALL): suppressed, no average" "$(team_expect "$SMALL")" "$(team_actual "$SMALL" manager)"
  expect_eq "small team expectation is really suppressed" t "$(team_actual "$SMALL" manager | cut -d'|' -f2 | sed 's/^true$/t/')"
else
  nok "no small team found in data"
fi
expect_eq "no min/max columns exposed" "scope,group_size,suppressed,avg_base_salary" \
  "$(super_val "SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'secure' AND table_name = 'team_salary_summary'")"
expect_eq "all_reports scope covers indirect reports" t \
  "$(as_reader "$MGR" manager "SELECT (SELECT group_size FROM team_salary_summary WHERE scope = 'all_reports') >= (SELECT group_size FROM team_salary_summary WHERE scope = 'direct_reports');")"

# ---------------------------------------------------------------------------
section "HR administrator persona ($HR)"
expect_eq "all salary records visible" 832 "$(as_reader "$HR" hr_admin "SELECT count(*) FROM salaries;")"
expect_eq "all birth dates visible" 218 "$(as_reader "$HR" hr_admin "SELECT count(*) FROM employees WHERE birth_date IS NOT NULL;")"
for t in leave_requests leave_balances training_enrollments performance_reviews; do
  expect_eq "$t: all rows" "$(super_val "SELECT count(*) FROM public.$t")" "$(as_reader "$HR" hr_admin "SELECT count(*) FROM $t;")"
done
expect_eq "HR analytics: average current salary per grade runs (CDI/CDD)" \
  "$(super_val "SELECT count(DISTINCT p.grade) FROM public.employees e JOIN public.job_positions p ON p.position_id = e.position_id WHERE e.termination_date IS NULL AND e.contract_type IN ('CDI','CDD') AND EXISTS (SELECT 1 FROM public.salaries s WHERE s.employee_id = e.employee_id AND s.effective_date <= $REF)")" \
  "$(as_reader "$HR" hr_admin "
WITH cur AS (SELECT s.employee_id, s.base_salary FROM salaries s WHERE s.effective_date = (SELECT MAX(s2.effective_date) FROM salaries s2 WHERE s2.employee_id = s.employee_id AND s2.effective_date <= '2026-12-01'))
SELECT count(*) FROM (SELECT p.grade FROM cur JOIN employees e ON e.employee_id = cur.employee_id JOIN job_positions p ON p.position_id = e.position_id WHERE e.termination_date IS NULL AND e.contract_type IN ('CDI','CDD') GROUP BY p.grade) g;")"

# ---------------------------------------------------------------------------
section "Cross-user isolation and trusted web path"
expect_eq "osiris_web with employee identity: same scope as generated SQL" "$own_sal" \
  "$(as_identity osiris_web "$EMP" employee "SELECT count(*) FROM secure.salaries;")"
expect_eq "two sequential transactions on one connection do not share identity" "832|$own_sal" "$(sql_as osiris_web <<SQL
BEGIN;
SELECT secure.set_identity($HR, 'hr_admin') \g /dev/null
SELECT count(*) FROM secure.salaries \gset hr_
COMMIT;
BEGIN;
SELECT secure.set_identity($EMP, 'employee') \g /dev/null
SELECT :hr_count || '|' || count(*) FROM secure.salaries;
COMMIT;
SQL
)"

summary "access control"
