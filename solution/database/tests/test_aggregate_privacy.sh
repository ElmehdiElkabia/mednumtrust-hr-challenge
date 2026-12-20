#!/usr/bin/env bash
# Aggregate privacy and statistical correctness (business_rules.md: groups of
# at least 5 people; managers get salary aggregates of their own team only).
#
# Synthetic fixtures: rows with ids >= 990000 (and departments 9901/9902) are
# inserted with full access INSIDE the test transaction, the query then runs
# with reader ACLs via the fixture owner (uncommitted rows are local). The
# transaction is always rolled back. The official data is never modified.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

EMP="${OSIRIS_TEST_EMPLOYEE_ID:?}"
MGR="${OSIRIS_TEST_MANAGER_ID:?}"
HR="${OSIRIS_TEST_HR_ADMIN_ID:?}"

# fx_reader FIXTURE_SQL EMPLOYEE_ID ROLE "SQL"
fx_reader() {
  sql_as super <<SQL
BEGIN;
$1
SET LOCAL ROLE osiris_ai;
SELECT secure.set_identity($2, '$3') \\g /dev/null
SET LOCAL ROLE osiris_reader;
SET LOCAL search_path = secure;
$4
ROLLBACK;
SQL
}
# fx_super FIXTURE_SQL "SQL" -> expectation computed with full access on the same fixture
fx_super() {
  sql_as super <<SQL
BEGIN;
$1
$2
ROLLBACK;
SQL
}

POS="(SELECT min(position_id) FROM public.job_positions)"
SITE="(SELECT min(site_id) FROM public.sites)"
EMP_COLS="employee_id, employee_code, first_name, last_name, work_email, gender, birth_date, hire_date, termination_date, termination_reason, contract_type, department_id, position_id, manager_id, site_id, work_mode, fte, status"
# people VALUES-list of (id, manager_id, contract_type, termination_date, department_id)
people() {
  cat <<SQL
INSERT INTO public.employees ($EMP_COLS)
SELECT id, 'SYN-' || id, 'Syn', 'P' || id, 'p' || id || '@example.test', 'F', DATE '1990-01-01', DATE '2020-01-01',
       term, CASE WHEN term IS NOT NULL THEN 'resignation' END, ct, dept, $POS, mgr, $SITE, 'onsite', 1.00,
       CASE WHEN term IS NULL THEN 'active' ELSE 'terminated' END
FROM (VALUES $1) AS f(id, mgr, ct, term, dept);
SQL
}

# Synthetic team of manager 990000 (department 9901):
#   990001..990005 eligible direct reports, current salaries 50k, 52k, 54k, 56k, 58k
#     (990001 has a salary history; 990002 has two rows on the same date)
#   990007 intern, 990008 former, 990009 no salary, 990010 future salary only: not eligible
#   K eligible indirect reports under 990001 (ids 990100+i, salary 60000 + 1000*i)
# team_fixture K [contract of 990005]
team_fixture() {
  local k="$1" c5="${2:-CDD}"
  cat <<SQL
INSERT INTO public.departments (department_id, code, name, cost_center, head_employee_id) VALUES (9901, 'SYN1', 'Synthetic 1', 'SYN1', NULL);
$(people "(990000, NULL::integer, 'CDI', NULL::date, 9901),
  (990001, 990000, 'CDI', NULL, 9901), (990002, 990000, 'CDI', NULL, 9901), (990003, 990000, 'CDI', NULL, 9901),
  (990004, 990000, 'CDI', NULL, 9901), (990005, 990000, '$c5', NULL, 9901),
  (990007, 990000, 'Stage', NULL, 9901), (990008, 990000, 'CDI', DATE '2025-06-30', 9901),
  (990009, 990000, 'CDI', NULL, 9901), (990010, 990000, 'CDI', NULL, 9901)")
INSERT INTO public.employees ($EMP_COLS)
SELECT 990100 + i, 'SYN-' || (990100 + i), 'Syn', 'I' || i, 'i' || i || '@example.test', 'M', DATE '1990-01-01', DATE '2020-01-01',
       NULL, NULL, 'CDI', 9901, $POS, 990001, $SITE, 'onsite', 1.00, 'active'
FROM generate_series(1, $k) AS i;
INSERT INTO public.salaries (salary_id, employee_id, effective_date, base_salary, bonus_target_pct, change_reason) VALUES
  (990001, 990001, DATE '2025-01-01', 40000, 0, 'hire'), (990011, 990001, DATE '2026-01-01', 50000, 0, 'annual_review'),
  (990002, 990002, DATE '2026-01-01', 51000, 0, 'hire'), (990012, 990002, DATE '2026-01-01', 52000, 0, 'adjustment'),
  (990003, 990003, DATE '2026-01-01', 54000, 0, 'hire'), (990004, 990004, DATE '2026-01-01', 56000, 0, 'hire'),
  (990005, 990005, DATE '2026-01-01', 58000, 0, 'hire'), (990007, 990007, DATE '2026-01-01', 20000, 0, 'hire'),
  (990008, 990008, DATE '2025-01-01', 30000, 0, 'hire'), (990010, 990010, DATE '2027-01-01', 90000, 0, 'hire');
INSERT INTO public.salaries (salary_id, employee_id, effective_date, base_salary, bonus_target_pct, change_reason)
SELECT 990100 + i, 990100 + i, DATE '2026-01-01', 60000 + 1000 * i, 0, 'hire' FROM generate_series(1, $k) AS i;
SQL
}
summary_of() { # FIXTURE -> "direct: size|suppressed|avg ; all: size|suppressed|avg"
  fx_reader "$1" 990000 manager "SELECT string_agg(scope || ':' || group_size || '|' || suppressed || '|' || COALESCE(avg_base_salary::text, 'null'), ' ' ORDER BY scope DESC) FROM team_salary_summary;"
}
all_avg() { # K -> expected all_reports average (5 direct = 270000, indirect 60000+1000*i)
  super_val "SELECT round((270000 + 60000 * $1 + 1000 * $1 * ($1 + 1) / 2)::numeric / (5 + $1), 0)"
}

# ---------------------------------------------------------------------------
section "Manager team salary: distinct eligible employees after all filters"
expect_eq "no indirect report: both scopes = the 5 eligible direct reports (intern, former, no salary, future salary excluded; same-day duplicate counted once)" \
  "direct_reports:5|false|54000 all_reports:5|false|54000" "$(summary_of "$(team_fixture 0)")"
expect_eq "naive max(effective_date) join would count 6 rows for these 5 people (why distinct matters)" 6 \
  "$(fx_super "$(team_fixture 0)" "SELECT count(*) FROM public.salaries s JOIN public.employees e USING (employee_id) WHERE e.manager_id = 990000 AND e.termination_date IS NULL AND e.contract_type IN ('CDI','CDD') AND s.effective_date = (SELECT max(s2.effective_date) FROM public.salaries s2 WHERE s2.employee_id = s.employee_id AND s2.effective_date <= DATE '2026-12-01');")"
expect_eq "4 eligible direct reports: suppressed, no average" \
  "direct_reports:4|true|null" "$(summary_of "$(team_fixture 0 Stage)" | cut -d' ' -f1)"

section "Manager team salary: overlapping scopes"
for k in 1 2 3 4; do
  expect_eq "indirect remainder of $k: all_reports suppressed (would reveal the remainder's average)" \
    "direct_reports:5|false|54000 all_reports:$((5 + k))|true|null" "$(summary_of "$(team_fixture "$k")")"
done
expect_eq "indirect remainder of 5: both scopes published" \
  "direct_reports:5|false|54000 all_reports:10|false|$(all_avg 5)" "$(summary_of "$(team_fixture 5)")"
expect_eq "direct_reports suppressed (4): all_reports alone may be published" \
  "direct_reports:4|true|null all_reports:5|false|$(super_val "SELECT round((50000 + 52000 + 54000 + 56000 + 61000)::numeric / 5, 0)")" \
  "$(summary_of "$(team_fixture 1 Stage)")"
expect_eq "the attack being prevented: with remainder 1, both averages recover that person's salary (61000) within rounding" t \
  "$(super_val "SELECT abs(6 * $(all_avg 1) - 5 * 54000 - 61000) <= 3")"
# Real data: no manager may publish two scopes whose difference is 1 to 4 people.
leaks=0
for m in $(super_val "SELECT DISTINCT manager_id FROM public.employees WHERE manager_id IS NOT NULL ORDER BY 1"); do
  r="$(as_reader "$m" manager "SELECT count(*) FROM team_salary_summary d JOIN team_salary_summary a ON d.scope = 'direct_reports' AND a.scope = 'all_reports' WHERE NOT d.suppressed AND NOT a.suppressed AND a.group_size - d.group_size BETWEEN 1 AND 4;")"
  [[ "$r" == 0 ]] || leaks=$((leaks + 1))
done
expect_eq "official data: no manager has two published scopes differing by 1 to 4 people" 0 "$leaks"
expect_eq "persona manager keeps the direct-team average" f \
  "$(as_reader "$MGR" manager "SELECT suppressed FROM team_salary_summary WHERE scope = 'direct_reports';")"
expect_eq "employee role: no team salary rows" 0 "$(as_reader "$EMP" employee "SELECT count(*) FROM team_salary_summary;")"

# ---------------------------------------------------------------------------
section "Workforce summary: group size counted after all filters"
dept_fixture() { # N current staff + 2 former employees in department 9902
  cat <<SQL
INSERT INTO public.departments (department_id, code, name, cost_center, head_employee_id) VALUES (9902, 'SYN2', 'Synthetic 2', 'SYN2', NULL);
$(people "(990201, NULL::integer, 'CDI', DATE '2024-03-31', 9902), (990202, NULL, 'CDI', DATE '2025-03-31', 9902)")
INSERT INTO public.employees ($EMP_COLS)
SELECT 990300 + i, 'SYN-' || (990300 + i), 'Syn', 'D' || i, 'd' || i || '@example.test', 'X', DATE '1990-01-01', DATE '2020-01-01',
       NULL, NULL, 'CDI', 9902, $POS, NULL, $SITE, 'remote', 0.80, 'active'
FROM generate_series(1, $1) AS i;
SQL
}
cell() { # FIXTURE -> department 9902 cell
  fx_reader "$1" "$EMP" employee "SELECT suppressed || '|' || COALESCE(headcount::text, 'null') || '|' || COALESCE(total_fte::text, 'null') FROM workforce_summary WHERE dimension = 'department' AND department_id = 9902;"
}
expect_eq "4 current staff (+2 former): suppressed, no figure" "true|null|null" "$(cell "$(dept_fixture 4)")"
expect_eq "5 current staff (+2 former): published, former employees not counted" "false|5|4.00" "$(cell "$(dept_fixture 5)")"
for n in 4 5; do
  expect_eq "fixture with $n: no published cell under 5, no breakdown with a single suppressed cell" "0|0" \
    "$(fx_reader "$(dept_fixture "$n")" "$EMP" employee "SELECT (SELECT count(*) FROM workforce_summary WHERE NOT suppressed AND headcount < 5) || '|' || (SELECT count(*) FROM (SELECT dimension FROM workforce_summary GROUP BY dimension HAVING count(*) FILTER (WHERE suppressed) = 1) d);")"
done

# ---------------------------------------------------------------------------
section "Workforce history: headcount and turnover (R2, R8)"
expect_eq "columns" "year,headcount_date,headcount_start,departures,turnover_rate_pct,suppressed" \
  "$(super_val "SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'secure' AND table_name = 'workforce_history'")"
r2() { echo "SELECT count(*) FROM public.employees WHERE hire_date <= DATE '$1-01-01' AND (termination_date IS NULL OR termination_date > DATE '$1-01-01')"; }
r8() { echo "SELECT count(*) FROM public.employees WHERE termination_date BETWEEN DATE '$1-01-01' AND DATE '$1-12-31'"; }
expect_eq "official data: every published headcount equals R2 on January 1st" \
  "$(super_val "SELECT string_agg(y || ':' || hc, ',' ORDER BY y) FROM (SELECT y, (SELECT count(*) FROM public.employees WHERE hire_date <= make_date(y, 1, 1) AND (termination_date IS NULL OR termination_date > make_date(y, 1, 1))) hc FROM generate_series((SELECT extract(year FROM min(hire_date))::int FROM public.employees), 2026) y) t WHERE hc >= 5")" \
  "$(as_reader "$EMP" employee "SELECT string_agg(year || ':' || headcount_start, ',' ORDER BY year) FROM workforce_history WHERE headcount_start IS NOT NULL;")"
expect_eq "official data: years with fewer than 5 employees on January 1st expose no headcount" \
  "$(super_val "SELECT count(*) FROM generate_series((SELECT extract(year FROM min(hire_date))::int FROM public.employees), 2026) y WHERE (SELECT count(*) FROM public.employees WHERE hire_date <= make_date(y, 1, 1) AND (termination_date IS NULL OR termination_date > make_date(y, 1, 1))) < 5")" \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM workforce_history WHERE headcount_start IS NULL AND suppressed;")"
dep26="$(super_val "$(r8 2026)")"; hc26="$(super_val "$(r2 2026)")"
if (( dep26 >= 5 )); then
  expect_eq "official data: 2026 turnover published and equal to R8 ($dep26 departures)" \
    "$dep26|$(super_val "SELECT round(100.0 * $dep26 / $hc26, 2)")" \
    "$(as_reader "$EMP" employee "SELECT departures || '|' || turnover_rate_pct FROM workforce_history WHERE year = 2026;")"
fi
small_year="$(super_val "SELECT y FROM generate_series(2016, 2025) AS g(y) WHERE (SELECT count(*) FROM public.employees WHERE termination_date BETWEEN make_date(y, 1, 1) AND make_date(y, 12, 31)) BETWEEN 1 AND 4 ORDER BY y DESC LIMIT 1")"
if [[ -n "$small_year" ]]; then
  expect_eq "official data: $small_year has 1 to 4 departures: departures and turnover withheld" "true|null|null" \
    "$(as_reader "$EMP" employee "SELECT suppressed || '|' || COALESCE(departures::text, 'null') || '|' || COALESCE(turnover_rate_pct::text, 'null') FROM workforce_history WHERE year = $small_year;")"
fi
leavers() { # N synthetic employees hired 2020-01-01 who left on 2023-06-30
  cat <<SQL
INSERT INTO public.departments (department_id, code, name, cost_center, head_employee_id) VALUES (9902, 'SYN2', 'Synthetic 2', 'SYN2', NULL);
INSERT INTO public.employees ($EMP_COLS)
SELECT 990400 + i, 'SYN-' || (990400 + i), 'Syn', 'L' || i, 'l' || i || '@example.test', 'F', DATE '1990-01-01', DATE '2020-01-01',
       DATE '2023-06-30', 'resignation', 'CDI', 9902, $POS, NULL, $SITE, 'onsite', 1.00, 'terminated'
FROM generate_series(1, $1) AS i;
SQL
}
for n in 4 5; do
  fx="$(leavers "$n")"
  dep="$(fx_super "$fx" "$(r8 2023);")"; hc="$(fx_super "$fx" "$(r2 2023);")"
  if (( dep >= 5 )); then expected="false|$hc|$dep|$(super_val "SELECT round(100.0 * $dep / $hc, 2)")"; else expected="true|$hc|null|null"; fi
  expect_eq "2023 with $n synthetic leavers ($dep departures in total): $( (( dep >= 5 )) && echo published || echo withheld )" "$expected" \
    "$(fx_reader "$fx" "$EMP" employee "SELECT suppressed || '|' || headcount_start || '|' || COALESCE(departures::text, 'null') || '|' || COALESCE(turnover_rate_pct::text, 'null') FROM workforce_history WHERE year = 2023;")"
done
ws_hist="SELECT md5(string_agg(ROW(w.*)::text, ';' ORDER BY w.year)) FROM workforce_history w;"
expect_eq "identical output for employee, manager and hr_admin" \
  "$(as_reader "$EMP" employee "$ws_hist")|$(as_reader "$EMP" employee "$ws_hist")" \
  "$(as_reader "$MGR" manager "$ws_hist")|$(as_reader "$HR" hr_admin "$ws_hist")"
expect_eq "suppressed rows carry no withheld figure" 0 \
  "$(as_reader "$EMP" employee "SELECT count(*) FROM workforce_history WHERE (headcount_start < 5) OR (departures < 5) OR (suppressed AND departures IS NOT NULL);")"

# ---------------------------------------------------------------------------
section "No silent partial aggregates"
out="$(as_reader "$EMP" employee "SELECT round(avg(fte), 2) FROM employees;")"; st=$?
expect_error "employee: FTE average over secure.employees refused (would use own row only)" "$out" "$st" "42501|OSIRIS_RESTRICTED"
out="$(as_reader "$EMP" employee "SELECT count(*) FROM employees WHERE hire_date <= DATE '2025-01-01';")"; st=$?
expect_error "employee: R2 headcount over secure.employees refused (use workforce_history)" "$out" "$st" "OSIRIS_RESTRICTED"
expect_eq "employee: the same statistic from workforce_summary is exact (R3)" \
  "$(super_val "SELECT sum(fte) FROM public.employees WHERE termination_date IS NULL")" \
  "$(as_reader "$EMP" employee "SELECT total_fte FROM workforce_summary WHERE dimension = 'company';")"
expect_eq "manager: FTE of direct team from secure.employees is exact (in scope)" \
  "$(super_val "SELECT sum(fte) FROM public.employees WHERE manager_id = $MGR AND termination_date IS NULL")" \
  "$(as_reader "$MGR" manager "SELECT sum(fte) FROM employees WHERE manager_id = $MGR AND termination_date IS NULL;")"
expect_eq "hr_admin: R2 headcount and R3 FTE from secure.employees are exact" \
  "$(super_val "SELECT ($(r2 2025)) || '|' || (SELECT sum(fte) FROM public.employees WHERE termination_date IS NULL)")" \
  "$(as_reader "$HR" hr_admin "SELECT (SELECT count(*) FROM employees WHERE hire_date <= DATE '2025-01-01' AND (termination_date IS NULL OR termination_date > DATE '2025-01-01')) || '|' || (SELECT sum(fte) FROM employees WHERE termination_date IS NULL);")"
expect_eq "fixture rows never persist" 0 "$(super_val "SELECT count(*) FROM public.employees WHERE employee_id >= 990000")"

summary "aggregate privacy"
