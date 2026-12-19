-- Repeatable. Runs as osiris_admin.
-- Protected HRIS interface for runtime roles and AI-generated SQL.
--
-- Each view has the SAME NAME and the SAME COLUMNS (same order) as the core
-- table, so SQL written for the original schema (examples.jsonl, business
-- rules) runs unchanged with search_path = secure. Every view returns zero
-- rows without a valid identity (fail closed).
--
-- Not exposed at all: public.employee_private, public.app_config.
-- Extra views (not in the core schema): secure.employee_directory here,
-- secure.team_salary_summary and secure.workforce_summary in 030.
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
-- Employees. Tiers come from secure_internal.employee_access (010).
--
-- secure.employee_directory: professional directory only (business_rules.md
-- "Directory"): current staff, every role, no personal attribute.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW secure.employee_directory WITH (security_barrier = true) AS
SELECT e.employee_id,
       e.employee_code,
       e.first_name,
       e.last_name,
       e.work_email,
       e.department_id,
       e.position_id,
       e.manager_id,
       e.site_id
FROM public.employees e
JOIN secure_internal.employee_access a ON a.employee_id = e.employee_id
WHERE a.in_directory;

COMMENT ON VIEW secure.employee_directory IS
  'Professional directory of current staff (name, code, work e-mail, department, position, manager, site). Same for every role.';

-- secure.employees: original table shape, for SQL written against the core
-- schema. Rows: current staff (directory) plus the caller's personal scope.
--   * directory columns: always visible
--   * hire_date, contract_type, work_mode, fte, status: self, a manager's
--     direct and indirect reports, hr_admin
--   * gender, birth_date, termination_reason: self or hr_admin
--   * termination_date: real value in scope; NULL for everyone else, which is
--     the true value because former employees outside the scope are not
--     returned at all (R1 headcounts stay correct for every role)
-- A masked value is never returned: USING it raises 42501 OSIRIS_RESTRICTED
-- (secure_internal.restricted_value), so a query can never silently compute
-- over partial data. Statistics on these columns for people outside the
-- caller's scope: secure.workforce_summary / workforce_history (030).
--
-- Two layers:
--   secure_internal.employee_rows (security_barrier): row filter, raw values
--     and access flags; not granted to anyone.
--   secure.employees (no barrier, projection only): masks with CASE. It is
--     flattened into the caller's query, so a masked column is evaluated only
--     for rows the query actually uses (e.g. after joining a recursive list
--     of reports), not for every directory row.
-- Casts keep the column types of public.employees (CASE changes varchar and
-- numeric types, which CREATE OR REPLACE VIEW would reject).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW secure_internal.employee_rows WITH (security_barrier = true) AS
SELECT e.employee_id, e.employee_code, e.first_name, e.last_name, e.work_email,
       e.gender, e.birth_date, e.hire_date, e.termination_date, e.termination_reason,
       e.contract_type, e.department_id, e.position_id, e.manager_id, e.site_id,
       e.work_mode, e.fte, e.status,
       a.work_record, a.personal_record
FROM public.employees e
JOIN secure_internal.employee_access a ON a.employee_id = e.employee_id
WHERE a.in_directory OR a.work_record;

COMMENT ON VIEW secure_internal.employee_rows IS
  'Rows of public.employees the caller may see (current staff + personal scope), with raw values and access flags. Internal: masking happens in secure.employees.';

CREATE OR REPLACE VIEW secure.employees WITH (security_barrier = false) AS
SELECT x.employee_id,
       x.employee_code,
       x.first_name,
       x.last_name,
       x.work_email,
       (CASE WHEN x.personal_record THEN x.gender
             ELSE secure_internal.restricted_value('gender', x.employee_id) END)::varchar(1)               AS gender,
       CASE WHEN x.personal_record THEN x.birth_date
            ELSE secure_internal.restricted_value('birth_date', x.employee_id)::date END                  AS birth_date,
       CASE WHEN x.work_record THEN x.hire_date
            ELSE secure_internal.restricted_value('hire_date', x.employee_id)::date END                   AS hire_date,
       CASE WHEN x.work_record THEN x.termination_date END                                                 AS termination_date,
       (CASE WHEN x.personal_record THEN x.termination_reason
             ELSE secure_internal.restricted_value('termination_reason', x.employee_id) END)::varchar     AS termination_reason,
       (CASE WHEN x.work_record THEN x.contract_type
             ELSE secure_internal.restricted_value('contract_type', x.employee_id) END)::varchar(12)      AS contract_type,
       x.department_id,
       x.position_id,
       x.manager_id,
       x.site_id,
       (CASE WHEN x.work_record THEN x.work_mode
             ELSE secure_internal.restricted_value('work_mode', x.employee_id) END)::varchar(8)           AS work_mode,
       (CASE WHEN x.work_record THEN x.fte
             ELSE secure_internal.restricted_value('fte', x.employee_id)::numeric END)::numeric(3,2)      AS fte,
       (CASE WHEN x.work_record THEN x.status
             ELSE secure_internal.restricted_value('status', x.employee_id) END)::varchar(12)             AS status
FROM secure_internal.employee_rows x;

COMMENT ON VIEW secure.employees IS
  'Core employees shape. Directory columns for current staff; employment terms for self, reports (managers) or all (hr_admin); gender, birth_date, termination_reason for self or hr_admin. Using a masked value raises 42501 OSIRIS_RESTRICTED.';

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
