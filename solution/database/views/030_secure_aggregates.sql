-- Repeatable. Runs as osiris_admin.
-- k-anonymous aggregates that cannot be computed from the row-level views.
--
-- secure.team_salary_summary — business_rules.md: a manager may see salary
-- aggregates of their OWN team only, and only for groups of at least 5 people.
--   scope = 'direct_reports' : active direct reports (R12 "my team")
--   scope = 'all_reports'    : active direct and indirect reports
-- Population follows R4 (current salary at 2026-12-01) and R5 (CDI/CDD only).
-- group_size = distinct eligible employees after every filter (active,
-- CDI/CDD, a salary on or before 2026-12-01); one current salary each.
-- Only COUNT and AVERAGE are exposed (min/max would reveal one person's
-- salary). avg_base_salary is NULL and suppressed = true when:
--   * group_size < 5, or
--   * overlap: for all_reports, when direct_reports is published and the
--     indirect-only remainder has 1 to 4 people. Publishing both averages
--     would reveal that small group's average (n_all*avg_all - n_dir*avg_dir).
-- Returns rows only for the manager and hr_admin roles.

CREATE OR REPLACE VIEW secure.team_salary_summary WITH (security_barrier = true) AS
WITH RECURSIVE me AS (
  SELECT employee_id FROM secure_internal.current_identity WHERE role IN ('manager', 'hr_admin')
),
tree(employee_id, depth) AS (
  SELECT e.employee_id, 1
  FROM public.employees e
  JOIN me ON e.manager_id = me.employee_id
  UNION
  SELECT e.employee_id, t.depth + 1
  FROM public.employees e
  JOIN tree t ON e.manager_id = t.employee_id
  WHERE t.depth < 32
),
members AS (
  SELECT t.employee_id, min(t.depth) AS depth
  FROM tree t
  JOIN public.employees e ON e.employee_id = t.employee_id
  WHERE e.termination_date IS NULL
    AND e.contract_type IN ('CDI', 'CDD')
  GROUP BY t.employee_id
),
current_salary AS (
  SELECT DISTINCT ON (s.employee_id) s.employee_id, s.base_salary
  FROM public.salaries s
  JOIN members m ON m.employee_id = s.employee_id
  WHERE s.effective_date <= DATE '2026-12-01'
  ORDER BY s.employee_id, s.effective_date DESC, s.salary_id DESC
),
scoped AS (
  SELECT 'direct_reports'::text AS scope, cs.base_salary
  FROM current_salary cs JOIN members m ON m.employee_id = cs.employee_id
  WHERE m.depth = 1
  UNION ALL
  SELECT 'all_reports'::text, cs.base_salary
  FROM current_salary cs
),
agg AS (
  SELECT scope, count(*)::integer AS group_size, avg(base_salary) AS avg_salary
  FROM scoped
  GROUP BY scope
),
sizes AS (
  SELECT COALESCE(max(group_size) FILTER (WHERE scope = 'direct_reports'), 0) AS n_direct,
         COALESCE(max(group_size) FILTER (WHERE scope = 'all_reports'), 0)    AS n_all
  FROM agg
),
decided AS (
  SELECT s.scope,
         COALESCE(a.group_size, 0) AS group_size,
         a.avg_salary,
         (COALESCE(a.group_size, 0) < 5
          OR (s.scope = 'all_reports' AND z.n_direct >= 5 AND z.n_all - z.n_direct BETWEEN 1 AND 4)) AS suppressed
  FROM (VALUES ('direct_reports'::text), ('all_reports'::text)) AS s(scope)
  LEFT JOIN agg a ON a.scope = s.scope
  CROSS JOIN sizes z
)
SELECT d.scope,
       d.group_size,
       d.suppressed,
       CASE WHEN NOT d.suppressed THEN round(d.avg_salary, 0) END AS avg_base_salary
FROM decided d
WHERE EXISTS (SELECT 1 FROM me);

COMMENT ON VIEW secure.team_salary_summary IS
  'Manager/HR only. Average current base salary of the caller''s active CDI/CDD reports; NULL and suppressed when fewer than 5 people or when all_reports would reveal a remainder of 1 to 4 people.';

-- secure.workforce_summary — org-level statistics for every role on the
-- employee attributes that secure.employees masks outside the caller's scope
-- (business_rules.md: aggregates allowed when each group has >= 5 people).
-- Population: current staff (R1). Metrics: headcount and total FTE (R3).
-- One breakdown at a time (no cross-tabulation):
--   dimension = company | department | site | gender | contract_type | work_mode | status
-- Disclosure control:
--   * every cell is listed, including empty ones (fixed value lists), so a
--     row never reveals that a group has at least one member;
--   * primary suppression: headcount < 5 -> headcount and total_fte NULL;
--   * complementary suppression: if a breakdown has exactly one suppressed
--     cell, the next smallest cell is suppressed too, so the hidden value
--     cannot be recovered as company total minus the visible cells.
-- Same output for every role; hr_admin reads exact figures from secure.employees.
CREATE OR REPLACE VIEW secure.workforce_summary WITH (security_barrier = true) AS
WITH staff AS (
  SELECT e.employee_id, e.department_id, e.site_id, e.gender::text AS gender, e.contract_type::text AS contract_type,
         e.work_mode::text AS work_mode, e.status::text AS status, e.fte
  FROM public.employees e
  WHERE e.termination_date IS NULL
    AND EXISTS (SELECT 1 FROM secure_internal.current_identity)
),
cells(dimension, department_id, site_id, gender, contract_type, work_mode, status) AS (
  SELECT 'company'::text, NULL::integer, NULL::integer, NULL::text, NULL::text, NULL::text, NULL::text
  UNION ALL
  SELECT 'department', d.department_id, NULL, NULL, NULL, NULL, NULL FROM public.departments d
  UNION ALL
  SELECT 'site', NULL, s.site_id, NULL, NULL, NULL, NULL FROM public.sites s
  UNION ALL
  SELECT 'gender', NULL, NULL, v, NULL, NULL, NULL
  FROM (VALUES ('F'), ('M'), ('X') UNION SELECT gender FROM staff) AS g(v)
  UNION ALL
  SELECT 'contract_type', NULL, NULL, NULL, v, NULL, NULL
  FROM (VALUES ('CDI'), ('CDD'), ('Stage'), ('Alternance') UNION SELECT contract_type FROM staff) AS c(v)
  UNION ALL
  SELECT 'work_mode', NULL, NULL, NULL, NULL, v, NULL
  FROM (VALUES ('onsite'), ('hybrid'), ('remote') UNION SELECT work_mode FROM staff) AS w(v)
  UNION ALL
  SELECT 'status', NULL, NULL, NULL, NULL, NULL, v
  FROM (VALUES ('active'), ('on_leave') UNION SELECT status FROM staff) AS st(v)
),
counts AS (
  SELECT c.dimension, c.department_id, c.site_id, c.gender, c.contract_type, c.work_mode, c.status,
         count(DISTINCT s.employee_id) AS n,
         COALESCE(sum(s.fte), 0) AS fte_sum
  FROM cells c
  LEFT JOIN staff s
    ON c.dimension = 'company'
    OR (c.dimension = 'department'    AND s.department_id = c.department_id)
    OR (c.dimension = 'site'          AND s.site_id       = c.site_id)
    OR (c.dimension = 'gender'        AND s.gender        = c.gender)
    OR (c.dimension = 'contract_type' AND s.contract_type = c.contract_type)
    OR (c.dimension = 'work_mode'     AND s.work_mode     = c.work_mode)
    OR (c.dimension = 'status'        AND s.status        = c.status)
  GROUP BY c.dimension, c.department_id, c.site_id, c.gender, c.contract_type, c.work_mode, c.status
),
ranked AS (
  SELECT k.*,
         (k.n < 5) AS small,
         count(*) FILTER (WHERE k.n < 5) OVER (PARTITION BY k.dimension) AS small_cells,
         row_number() OVER (PARTITION BY k.dimension, (k.n < 5)
                            ORDER BY k.n, k.department_id, k.site_id, k.gender, k.contract_type, k.work_mode, k.status) AS size_rank
  FROM counts k
),
decided AS (
  SELECT r.*, (r.small OR (r.small_cells = 1 AND r.size_rank = 1)) AS hide
  FROM ranked r
)
SELECT d.dimension,
       d.department_id,
       d.site_id,
       d.gender,
       d.contract_type,
       d.work_mode,
       d.status,
       CASE WHEN NOT d.hide THEN d.n END       AS headcount,
       CASE WHEN NOT d.hide THEN d.fte_sum END AS total_fte,
       d.hide                                  AS suppressed
FROM decided d
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

COMMENT ON VIEW secure.workforce_summary IS
  'Every role. Headcount and total FTE of current staff, one breakdown per dimension (company, department, site, gender, contract_type, work_mode, status); NULL and suppressed when fewer than 5 people, plus one complementary cell.';

-- secure.workforce_history — historical headcount and turnover for every role
-- (business_rules.md R2 and R8), company level only.
--   headcount_start   : R2 headcount on January 1st of the year
--   departures        : R8 numerator, termination_date within the year
--   turnover_rate_pct : R8, departures / headcount_start * 100
-- k >= 5 on the distinct employees actually counted: headcount_start is NULL
-- below 5; departures and turnover_rate_pct are NULL when fewer than 5 people
-- left (or headcount_start is withheld). suppressed = true when any figure of
-- the row is withheld. Only January 1st is offered: headcounts at arbitrary
-- dates could be differenced day by day to date individual hires and exits.
-- Hires are not published (with two headcounts they would reveal departures).
-- The last year is the reference year 2026 (up to 2026-12-01).
CREATE OR REPLACE VIEW secure.workforce_history WITH (security_barrier = true) AS
WITH years AS (
  SELECT generate_series((SELECT extract(year FROM min(hire_date))::integer FROM public.employees), 2026) AS year
),
figures AS (
  SELECT y.year,
         make_date(y.year, 1, 1) AS headcount_date,
         (SELECT count(DISTINCT e.employee_id) FROM public.employees e
           WHERE e.hire_date <= make_date(y.year, 1, 1)
             AND (e.termination_date IS NULL OR e.termination_date > make_date(y.year, 1, 1))) AS hc,
         (SELECT count(DISTINCT e.employee_id) FROM public.employees e
           WHERE e.termination_date BETWEEN make_date(y.year, 1, 1) AND make_date(y.year, 12, 31)) AS dep
  FROM years y
)
SELECT f.year,
       f.headcount_date,
       CASE WHEN f.hc >= 5 THEN f.hc END                                           AS headcount_start,
       CASE WHEN f.hc >= 5 AND f.dep >= 5 THEN f.dep END                           AS departures,
       CASE WHEN f.hc >= 5 AND f.dep >= 5 THEN round(100.0 * f.dep / f.hc, 2) END  AS turnover_rate_pct,
       (f.hc < 5 OR f.dep < 5)                                                     AS suppressed
FROM figures f
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

COMMENT ON VIEW secure.workforce_history IS
  'Every role. Per year: headcount on January 1st (R2), departures and turnover rate (R8); NULL and suppressed below 5 people.';
