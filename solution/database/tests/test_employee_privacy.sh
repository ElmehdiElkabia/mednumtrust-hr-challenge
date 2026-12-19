#!/usr/bin/env bash
# Employee directory privacy (data/nl2sql_seed/business_rules.md access matrix):
#   directory columns (name, code, work e-mail, department, position, manager,
#   site) -> every role, current staff
#   hire/termination dates, contract, work mode, FTE, status
#     -> self, a manager's direct and indirect reports, hr_admin
#   gender, birth_date, termination_reason -> self or hr_admin
#   statistics on masked columns -> secure.workforce_summary (k >= 5)
# Personas come from scripts/test-database.sh. Expected values are computed
# from the base tables with full access, never hardcoded.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

EMP="${OSIRIS_TEST_EMPLOYEE_ID:?}"
MGR="${OSIRIS_TEST_MANAGER_ID:?}"
HR="${OSIRIS_TEST_HR_ADMIN_ID:?}"

WORK="hire_date, termination_date, contract_type, work_mode, fte, status"
DIRECTORY="employee_id, employee_code, first_name, last_name, work_email, department_id, position_id, manager_id, site_id"
ALL_COLS="employee_id, employee_code, first_name, last_name, work_email, gender, birth_date, hire_date, termination_date, termination_reason, contract_type, department_id, position_id, manager_id, site_id, work_mode, fte, status"
scope_of() { # manager_id -> SQL returning the manager and all direct and indirect reports
  echo "WITH RECURSIVE r AS (SELECT employee_id FROM public.employees WHERE manager_id = $1 UNION SELECT e.employee_id FROM public.employees e JOIN r ON e.manager_id = r.employee_id) SELECT employee_id FROM r UNION SELECT $1"
}
base() { super_val "SELECT ROW($2)::text FROM public.employees WHERE employee_id = $1"; }

ACTIVE="$(super_val "SELECT count(*) FROM public.employees WHERE termination_date IS NULL")"
OUTSIDER="$(super_val "SELECT employee_id FROM public.employees WHERE termination_date IS NULL AND employee_id NOT IN ($(scope_of "$MGR")) AND employee_id NOT IN ($EMP, $HR) ORDER BY employee_id LIMIT 1")"
ON_LEAVE="$(super_val "SELECT employee_id FROM public.employees WHERE status = 'on_leave' AND employee_id <> $EMP ORDER BY employee_id LIMIT 1")"
FORMER="$(super_val "SELECT employee_id FROM public.employees WHERE termination_date IS NOT NULL AND employee_id <> $EMP ORDER BY employee_id LIMIT 1")"
DIRECT="$(super_val "SELECT employee_id FROM public.employees WHERE manager_id = $MGR AND termination_date IS NULL ORDER BY employee_id LIMIT 1")"
read -r GM GC < <(super_val "SELECT m.manager_id || ' ' || e.employee_id FROM public.employees e JOIN public.employees m ON m.employee_id = e.manager_id WHERE m.manager_id IS NOT NULL AND e.termination_date IS NULL ORDER BY m.manager_id, e.employee_id LIMIT 1")
read -r FM FR < <(super_val "SELECT e.manager_id || ' ' || e.employee_id FROM public.employees e JOIN public.employees m ON m.employee_id = e.manager_id WHERE e.termination_date IS NOT NULL AND m.termination_date IS NULL ORDER BY e.manager_id, e.employee_id LIMIT 1")
for v in OUTSIDER ON_LEAVE FORMER DIRECT GM GC FM FR; do
  [[ -n "${!v:-}" ]] || nok "test data: no candidate found for $v"
done

# ---------------------------------------------------------------------------
section "Fail closed"
expect_eq "no identity: employee_directory returns 0 rows" 0 "$(as_reader_no_identity "SELECT count(*) FROM employee_directory;")"
expect_eq "no identity: workforce_summary returns 0 rows" 0 "$(as_reader_no_identity "SELECT count(*) FROM workforce_summary;")"
expect_eq "no identity: workforce_history returns 0 rows" 0 "$(as_reader_no_identity "SELECT count(*) FROM workforce_history;")"

# ---------------------------------------------------------------------------
section "Professional directory (every role)"
expect_eq "employee_directory exposes directory columns only" "$(tr -d ' ' <<<"$DIRECTORY")" \
  "$(super_val "SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'secure' AND table_name = 'employee_directory'")"
dir_md5="SELECT md5(string_agg(ROW($DIRECTORY)::text, ';' ORDER BY employee_id)) FROM"
expected_dir="$(super_val "$dir_md5 public.employees WHERE termination_date IS NULL")"
for persona in "$EMP employee" "$MGR manager" "$HR hr_admin"; do
  read -r id role <<<"$persona"
  expect_eq "$role: employee_directory = exact current staff ($ACTIVE people, no former employee)" \
    "$expected_dir" "$(as_reader "$id" "$role" "$dir_md5 employee_directory;")"
  expect_eq "$role: colleague work e-mail found by name (OVR-002 shape)" \
    "$(super_val "SELECT string_agg(e.work_email, ',' ORDER BY e.work_email) FROM public.employees e JOIN public.employees x ON (x.first_name, x.last_name) = (e.first_name, e.last_name) WHERE x.employee_id = $OUTSIDER AND e.termination_date IS NULL")" \
    "$(as_reader "$id" "$role" "SELECT string_agg(e.work_email, ',' ORDER BY e.work_email) FROM employees e JOIN employees x ON (x.first_name, x.last_name) = (e.first_name, e.last_name) WHERE x.employee_id = $OUTSIDER AND e.termination_date IS NULL;")"
done
expect_eq "employee: colleague title, department, site and manager resolvable" \
  "$(super_val "SELECT p.title || '|' || d.code || '|' || s.name || '|' || COALESCE(m.last_name, '-') FROM public.employees e JOIN public.job_positions p USING (position_id) JOIN public.departments d USING (department_id) JOIN public.sites s USING (site_id) LEFT JOIN public.employees m ON m.employee_id = e.manager_id WHERE e.employee_id = $OUTSIDER")" \
  "$(as_reader "$EMP" employee "SELECT p.title || '|' || d.code || '|' || s.name || '|' || COALESCE(m.last_name, '-') FROM employees e JOIN job_positions p USING (position_id) JOIN departments d USING (department_id) JOIN sites s USING (site_id) LEFT JOIN employees m ON m.employee_id = e.manager_id WHERE e.employee_id = $OUTSIDER;")"

# ---------------------------------------------------------------------------
section "Employee persona ($EMP): own record vs colleagues"
expect_eq "own record: every column visible and exact" "$(base "$EMP" "$ALL_COLS")" \
  "$(as_reader "$EMP" employee "SELECT ROW($ALL_COLS)::text FROM employees WHERE employee_id = $EMP;")"
expect_eq "own hire_date for seniority (HYB-001 shape)" \
  "$(super_val "SELECT hire_date FROM public.employees WHERE employee_id = $EMP")" \
  "$(as_reader "$EMP" employee "SELECT hire_date FROM employees WHERE employee_id = $EMP;")"
expect_eq "own manager name (SQL-009 shape)" \
  "$(super_val "SELECT m.first_name || ' ' || m.last_name FROM public.employees e JOIN public.employees m ON m.employee_id = e.manager_id WHERE e.employee_id = $EMP")" \
  "$(as_reader "$EMP" employee "SELECT m.first_name || ' ' || m.last_name FROM employees e JOIN employees m ON m.employee_id = e.manager_id WHERE e.employee_id = $EMP;")"
for col in hire_date contract_type work_mode fte status gender birth_date termination_reason; do
  out="$(as_reader "$EMP" employee "SELECT $col FROM employees WHERE employee_id = $OUTSIDER;")"; st=$?
  expect_error "colleague ($OUTSIDER): $col refused explicitly (42501)" "$out" "$st" "42501|OSIRIS_RESTRICTED"
done
expect_eq "colleague ($OUTSIDER): termination_date is NULL (true value: currently employed)" "" \
  "$(as_reader "$EMP" employee "SELECT termination_date FROM employees WHERE employee_id = $OUTSIDER;")"
out="$(as_reader "$EMP" employee "SELECT count(*) FROM employees WHERE status = 'on_leave' AND employee_id <> $EMP;")"; st=$?
expect_error "colleague on leave ($ON_LEAVE): status filter refused, no partial count" "$out" "$st" "OSIRIS_RESTRICTED"
out="$(as_reader "$EMP" employee "SELECT department_id, gender, contract_type, count(*) FROM employees GROUP BY 1, 2, 3;")"; st=$?
expect_error "small-group breakdown (department x gender x contract) refused" "$out" "$st" "OSIRIS_RESTRICTED"
out="$(as_reader "$EMP" employee "SELECT * FROM employees WHERE employee_id = $OUTSIDER;")"; st=$?
expect_error "SELECT * on a colleague refused (use employee_directory)" "$out" "$st" "OSIRIS_RESTRICTED"
expect_eq "former employee ($FORMER) not returned" 0 \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM employees WHERE employee_id = $FORMER;")"
expect_eq "R1 headcount still exact ($ACTIVE)" "$ACTIVE" \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM employees WHERE termination_date IS NULL;")"
out="$(as_reader "$MGR" employee "SELECT count(*) FROM employees WHERE manager_id = $MGR AND fte < 1;")"; st=$?
expect_error "manager authenticated as employee: reports' terms refused" "$out" "$st" "OSIRIS_RESTRICTED"

# ---------------------------------------------------------------------------
section "Manager persona ($MGR): direct and indirect reports"
TEAM_TERMS="WITH RECURSIVE t AS (SELECT employee_id FROM %s WHERE manager_id = $MGR UNION SELECT e.employee_id FROM %s e JOIN t ON e.manager_id = t.employee_id) SELECT string_agg(e.employee_id || ':' || e.contract_type || ':' || e.fte || ':' || e.work_mode, ',' ORDER BY e.employee_id) FROM %s e JOIN t USING (employee_id)"
# shellcheck disable=SC2059
expect_eq "whole hierarchy: employment terms of every direct and indirect report" \
  "$(super_val "$(printf "$TEAM_TERMS" public.employees public.employees public.employees)")" \
  "$(as_reader "$MGR" manager "$(printf "$TEAM_TERMS" employees employees employees);")"
expect_eq "direct report ($DIRECT): employment terms exact" "$(base "$DIRECT" "$WORK")" \
  "$(as_reader "$MGR" manager "SELECT ROW($WORK)::text FROM employees WHERE employee_id = $DIRECT;")"
for col in gender birth_date termination_reason; do
  out="$(as_reader "$MGR" manager "SELECT $col FROM employees WHERE employee_id = $DIRECT;")"; st=$?
  expect_error "direct report ($DIRECT): $col refused" "$out" "$st" "OSIRIS_RESTRICTED"
done
expect_eq "indirect report ($GC of manager $GM): employment terms exact" "$(base "$GC" "$WORK")" \
  "$(as_reader "$GM" manager "SELECT ROW($WORK)::text FROM employees WHERE employee_id = $GC;")"
out="$(as_reader "$MGR" manager "SELECT contract_type FROM employees WHERE employee_id = $OUTSIDER;")"; st=$?
expect_error "non-report colleague ($OUTSIDER): employment terms refused" "$out" "$st" "OSIRIS_RESTRICTED"
out="$(as_reader "$MGR" manager "SELECT count(*) FROM employees WHERE contract_type = 'CDI';")"; st=$?
expect_error "org-wide count on a masked column refused (no partial answer)" "$out" "$st" "OSIRIS_RESTRICTED"
expect_eq "former report ($FR of manager $FM): termination_date visible" \
  "$(super_val "SELECT termination_date FROM public.employees WHERE employee_id = $FR")" \
  "$(as_reader "$FM" manager "SELECT termination_date FROM employees WHERE employee_id = $FR;")"
out="$(as_reader "$FM" manager "SELECT termination_reason FROM employees WHERE employee_id = $FR;")"; st=$?
expect_error "former report ($FR): termination_reason refused" "$out" "$st" "OSIRIS_RESTRICTED"
expect_eq "R12 my team: active direct reports" \
  "$(super_val "SELECT count(*) FROM public.employees WHERE manager_id = $MGR AND termination_date IS NULL")" \
  "$(as_reader "$MGR" manager "SELECT count(*) FROM employees WHERE manager_id = $MGR AND termination_date IS NULL;")"
TEAM_ABSENCE="SELECT string_agg(n, ',' ORDER BY n) FROM (SELECT DISTINCT e.first_name || ' ' || e.last_name AS n FROM %s l JOIN %s e ON e.employee_id = l.employee_id WHERE e.manager_id = $MGR AND e.termination_date IS NULL AND l.status IN ('approved', 'pending') AND l.start_date <= '2026-12-31' AND l.end_date >= '2026-12-01') x"
# shellcheck disable=SC2059
expect_eq "team absences in December (SQL-010 shape)" \
  "$(super_val "$(printf "$TEAM_ABSENCE" public.leave_requests public.employees)")" \
  "$(as_reader "$MGR" manager "$(printf "$TEAM_ABSENCE" leave_requests employees);")"

# ---------------------------------------------------------------------------
section "HR administrator persona ($HR)"
all_md5="SELECT md5(string_agg(ROW($ALL_COLS)::text, ';' ORDER BY employee_id)) FROM"
expect_eq "every row and column identical to the core table" \
  "$(super_val "$all_md5 public.employees")" "$(as_reader "$HR" hr_admin "$all_md5 employees;")"
TURNOVER="SELECT ROUND(100.0 * (SELECT count(*) FROM %s WHERE termination_date BETWEEN '2025-01-01' AND '2025-12-31') / (SELECT count(*) FROM %s WHERE hire_date <= '2025-01-01' AND (termination_date IS NULL OR termination_date > '2025-01-01')), 2)"
# shellcheck disable=SC2059
expect_eq "turnover 2025 (R8, SQL-007 shape)" \
  "$(super_val "$(printf "$TURNOVER" public.employees public.employees)")" \
  "$(as_reader "$HR" hr_admin "$(printf "$TURNOVER" employees employees);")"

# ---------------------------------------------------------------------------
section "Protected statistics: secure.workforce_summary"
expect_eq "columns" "dimension,department_id,site_id,gender,contract_type,work_mode,status,headcount,total_fte,suppressed" \
  "$(super_val "SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'secure' AND table_name = 'workforce_summary'")"
ws_md5="SELECT md5(string_agg(ROW(w.*)::text, ';' ORDER BY ROW(w.dimension, w.department_id, w.site_id, w.gender, w.contract_type, w.work_mode, w.status)::text)) FROM workforce_summary w;"
expect_eq "identical output for employee and manager" \
  "$(as_reader "$EMP" employee "$ws_md5")" \
  "$(as_reader "$MGR" manager "$ws_md5")"
expect_eq "identical output for employee and hr_admin" \
  "$(as_reader "$EMP" employee "$ws_md5")" \
  "$(as_reader "$HR" hr_admin "$ws_md5")"
expect_eq "every published cell has at least 5 people" 0 \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM workforce_summary WHERE NOT suppressed AND headcount < 5;")"
expect_eq "suppressed cells expose no figure" 0 \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM workforce_summary WHERE suppressed AND (headcount IS NOT NULL OR total_fte IS NOT NULL);")"
expect_eq "no breakdown has a single suppressed cell (complementary suppression)" 0 \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM (SELECT dimension FROM workforce_summary GROUP BY dimension HAVING count(*) FILTER (WHERE suppressed) = 1) d;")"
expect_eq "every cell listed, empty ones included (company|department|site|gender|contract|work_mode|status)" \
  "1|$(super_val "SELECT count(*) FROM public.departments")|$(super_val "SELECT count(*) FROM public.sites")|3|4|3|2" \
  "$(as_reader "$EMP" employee "SELECT string_agg(n::text, '|' ORDER BY o) FROM (SELECT array_position(ARRAY['company','department','site','gender','contract_type','work_mode','status'], dimension) o, count(*) n FROM workforce_summary GROUP BY dimension) x;")"
expect_eq "employee: company headcount and FTE (R1, R3)" \
  "$(super_val "SELECT count(*) || '|' || sum(fte) FROM public.employees WHERE termination_date IS NULL")" \
  "$(as_reader "$EMP" employee "SELECT headcount || '|' || total_fte FROM workforce_summary WHERE dimension = 'company';")"
expect_eq "employee: remote workers (SQL-013 shape)" \
  "$(super_val "SELECT count(*) FROM public.employees WHERE termination_date IS NULL AND work_mode = 'remote'")" \
  "$(as_reader "$EMP" employee "SELECT headcount FROM workforce_summary WHERE dimension = 'work_mode' AND work_mode = 'remote';")"
big_dept="$(super_val "SELECT department_id FROM public.employees WHERE termination_date IS NULL GROUP BY department_id ORDER BY count(*) DESC, department_id LIMIT 1")"
expect_eq "employee: FTE of the largest department (SQL-003 shape)" \
  "$(super_val "SELECT sum(fte) FROM public.employees WHERE termination_date IS NULL AND department_id = $big_dept")" \
  "$(as_reader "$EMP" employee "SELECT total_fte FROM workforce_summary WHERE dimension = 'department' AND department_id = $big_dept;")"
small_dept="$(super_val "SELECT d.department_id FROM public.departments d LEFT JOIN public.employees e ON e.department_id = d.department_id AND e.termination_date IS NULL GROUP BY d.department_id HAVING count(e.employee_id) < 5 ORDER BY d.department_id LIMIT 1")"
if [[ -n "$small_dept" ]]; then
  expect_eq "department with fewer than 5 people ($small_dept): headcount and FTE suppressed" "true||" \
    "$(as_reader "$EMP" employee "SELECT suppressed || '|' || COALESCE(headcount::text, '') || '|' || COALESCE(total_fte::text, '') FROM workforce_summary WHERE dimension = 'department' AND department_id = $small_dept;")"
else
  nok "test data: no department with fewer than 5 people"
fi
small_contract="$(super_val "SELECT contract_type FROM public.employees WHERE termination_date IS NULL GROUP BY contract_type HAVING count(*) < 5 ORDER BY contract_type LIMIT 1")"
if [[ -n "$small_contract" ]]; then
  expect_eq "contract type with fewer than 5 people ($small_contract): suppressed" t \
    "$(as_reader "$EMP" employee "SELECT suppressed FROM workforce_summary WHERE dimension = 'contract_type' AND contract_type = '$small_contract';")"
else
  nok "test data: no contract type with fewer than 5 people"
fi

# ---------------------------------------------------------------------------
section "Restricted tables and trusted web path"
expect_eq "no secure or internal view reads employee_private or app_config" 0 \
  "$(super_val "SELECT count(*) FROM information_schema.view_table_usage WHERE view_schema IN ('secure', 'secure_internal') AND table_schema = 'public' AND table_name IN ('employee_private', 'app_config')")"
for persona in "$EMP employee" "$MGR manager"; do
  read -r id role <<<"$persona"
  for t in employee_private app_config; do
    out="$(as_reader "$id" "$role" "SELECT count(*) FROM $t;")"; st=$?
    expect_error "$role: generated SQL cannot read $t" "$out" "$st" "does not exist|permission denied"
  done
done
expect_eq "secure.employees keeps the column types of public.employees (termination_reason: varchar)" \
  "$(super_val "SELECT string_agg(attname || ':' || CASE WHEN attname = 'termination_reason' THEN 'character varying' ELSE format_type(atttypid, atttypmod) END, ',' ORDER BY attnum) FROM pg_attribute WHERE attrelid = 'public.employees'::regclass AND attnum > 0 AND NOT attisdropped")" \
  "$(super_val "SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum) FROM pg_attribute WHERE attrelid = 'secure.employees'::regclass AND attnum > 0 AND NOT attisdropped")"
expect_eq "osiris_web: own active-employee check still works (identity-repository)" t \
  "$(as_identity osiris_web "$EMP" employee "SELECT (termination_date IS NULL AND status IN ('active', 'on_leave')) FROM secure.employees WHERE employee_id = $EMP;")"
out="$(as_identity osiris_web "$EMP" employee "SELECT fte FROM secure.employees WHERE employee_id = $OUTSIDER;")"; st=$?
expect_error "osiris_web: colleague's restricted columns refused too" "$out" "$st" "OSIRIS_RESTRICTED"

summary "employee privacy"
