-- Repeatable. Runs as osiris_admin.
-- k-anonymous aggregates that cannot be computed from the row-level views.
--
-- secure.team_salary_summary — business_rules.md: a manager may see salary
-- aggregates of their OWN team only, and only for groups of at least 5 people.
--   scope = 'direct_reports' : active direct reports (R12 "my team")
--   scope = 'all_reports'    : active direct and indirect reports
-- Population follows R4 (current salary at 2026-12-01) and R5 (CDI/CDD only).
-- Only COUNT and AVERAGE are exposed (min/max would reveal one person's
-- salary). When group_size < 5, avg_base_salary is NULL and suppressed = true.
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
)
SELECT s.scope,
       COALESCE(a.group_size, 0)                                   AS group_size,
       (COALESCE(a.group_size, 0) < 5)                             AS suppressed,
       CASE WHEN a.group_size >= 5 THEN round(a.avg_salary, 0) END AS avg_base_salary
FROM (VALUES ('direct_reports'::text), ('all_reports'::text)) AS s(scope)
LEFT JOIN agg a ON a.scope = s.scope
WHERE EXISTS (SELECT 1 FROM me);

COMMENT ON VIEW secure.team_salary_summary IS
  'Manager/HR only. Average current base salary of the caller''s active CDI/CDD reports; NULL and suppressed when fewer than 5 people.';
