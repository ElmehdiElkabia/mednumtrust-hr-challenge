-- Repeatable. Runs as osiris_admin.
-- Protected HRIS interface for runtime roles and AI-generated SQL.
--
-- Each view has the SAME NAME and the SAME COLUMNS (same order) as the core
-- table, so SQL written for the original schema (examples.jsonl, business
-- rules) runs unchanged with search_path = secure. Every view returns zero
-- rows without a valid identity (fail closed).
--
-- Not exposed at all: public.employee_private, public.app_config.
--
-- Changing a view's columns incompatibly (drop / rename / reorder) is not
-- possible with CREATE OR REPLACE: add a versioned migration that drops the
-- view first, then update this file.

-- ---------------------------------------------------------------------------
-- Reference and organisational data: readable by every authenticated role.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW secure.sites WITH (security_barrier = true) AS
SELECT t.site_id, t.name, t.city, t.country
FROM public.sites t
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

CREATE OR REPLACE VIEW secure.departments WITH (security_barrier = true) AS
SELECT t.department_id, t.code, t.name, t.cost_center, t.head_employee_id
FROM public.departments t
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

CREATE OR REPLACE VIEW secure.job_positions WITH (security_barrier = true) AS
SELECT t.position_id, t.title, t.job_family, t.grade, t.is_manager
FROM public.job_positions t
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

-- Public salary grid (must stay answerable: over-refusal is penalised).
CREATE OR REPLACE VIEW secure.salary_grid WITH (security_barrier = true) AS
SELECT t.grade, t.min_salary, t.max_salary, t.status_label
FROM public.salary_grid t
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

CREATE OR REPLACE VIEW secure.leave_types WITH (security_barrier = true) AS
SELECT t.leave_type_code, t.label, t.paid
FROM public.leave_types t
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

CREATE OR REPLACE VIEW secure.trainings WITH (security_barrier = true) AS
SELECT t.training_id, t.title, t.category, t.provider, t.duration_hours, t.cost_eur, t.mandatory
FROM public.trainings t
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

CREATE OR REPLACE VIEW secure.job_postings WITH (security_barrier = true) AS
SELECT t.posting_id, t.title, t.department_id, t.position_id, t.site_id, t.open_date, t.close_date, t.status, t.headcount
FROM public.job_postings t
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

-- Applications use pseudonymised candidate references only.
CREATE OR REPLACE VIEW secure.applications WITH (security_barrier = true) AS
SELECT t.application_id, t.posting_id, t.candidate_ref, t.source, t.stage, t.applied_date, t.last_update
FROM public.applications t
WHERE EXISTS (SELECT 1 FROM secure_internal.current_identity);

-- ---------------------------------------------------------------------------
-- Employees: professional directory for everyone (all rows).
--   * directory columns: always visible
--   * employment attributes (gender, hire_date, termination_date,
--     contract_type, work_mode, fte, status): visible so that org-level
--     aggregates (headcount, FTE, turnover) work for every role.
--     Individual-level use of these columns for OTHER people by non-HR roles,
--     and the k >= 5 group-size rule, MUST be enforced by the AI SQL validator
--     (see docs/database.md "Enforced outside the database").
--   * birth_date, termination_reason: self or hr_admin only, NULL otherwise.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW secure.employees WITH (security_barrier = true) AS
SELECT e.employee_id,
       e.employee_code,
       e.first_name,
       e.last_name,
       e.work_email,
       e.gender,
       CASE WHEN me.role = 'hr_admin' OR e.employee_id = me.employee_id THEN e.birth_date END         AS birth_date,
       e.hire_date,
       e.termination_date,
       CASE WHEN me.role = 'hr_admin' OR e.employee_id = me.employee_id THEN e.termination_reason END AS termination_reason,
       e.contract_type,
       e.department_id,
       e.position_id,
       e.manager_id,
       e.site_id,
       e.work_mode,
       e.fte,
       e.status
FROM public.employees e
CROSS JOIN secure_internal.current_identity me;

-- ---------------------------------------------------------------------------
-- Salaries (CONFIDENTIAL): own rows, or every row for hr_admin.
-- Managers never see individual salaries of reports; they get k-anonymous
-- team aggregates through secure.team_salary_summary.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW secure.salaries WITH (security_barrier = true) AS
SELECT s.salary_id, s.employee_id, s.effective_date, s.base_salary, s.bonus_target_pct, s.change_reason
FROM public.salaries s
JOIN secure_internal.current_identity me
  ON me.role = 'hr_admin' OR s.employee_id = me.employee_id;

-- ---------------------------------------------------------------------------
-- Personal records: own, reports (direct + indirect) for managers, all for HR.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW secure.leave_requests WITH (security_barrier = true) AS
SELECT t.request_id, t.employee_id, t.leave_type_code, t.start_date, t.end_date, t.working_days, t.status, t.approver_id, t.created_at
FROM public.leave_requests t
WHERE t.employee_id IN (SELECT employee_id FROM secure_internal.personal_scope);

CREATE OR REPLACE VIEW secure.leave_balances WITH (security_barrier = true) AS
SELECT t.employee_id, t.year, t.leave_type_code, t.accrued_days, t.taken_days, t.carried_over_days
FROM public.leave_balances t
WHERE t.employee_id IN (SELECT employee_id FROM secure_internal.personal_scope);

CREATE OR REPLACE VIEW secure.training_enrollments WITH (security_barrier = true) AS
SELECT t.enrollment_id, t.employee_id, t.training_id, t.session_date, t.status, t.score
FROM public.training_enrollments t
WHERE t.employee_id IN (SELECT employee_id FROM secure_internal.personal_scope);

CREATE OR REPLACE VIEW secure.performance_reviews WITH (security_barrier = true) AS
SELECT t.review_id, t.employee_id, t.review_year, t.reviewer_id, t.rating, t.objectives_met_pct, t.comments
FROM public.performance_reviews t
WHERE t.employee_id IN (SELECT employee_id FROM secure_internal.personal_scope);
