-- Read views for generated SQL. The chatbot still has no right on the HR tables themselves.
-- Each view filters on the identity of the transaction, so access holds even if a query is wrong.
-- employee_private, app_config and the private columns are not in any view.

CREATE SCHEMA IF NOT EXISTS hr;
REVOKE ALL ON SCHEMA hr FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA hr TO hr_view_owner;
GRANT USAGE ON SCHEMA hr TO chatbot_ro;

GRANT SELECT ON public.sites, public.departments, public.job_positions, public.salary_grid, public.employees,
    public.salaries, public.leave_types, public.leave_requests, public.leave_balances, public.trainings,
    public.training_enrollments, public.performance_reviews, public.job_postings, public.applications
    TO hr_view_owner;

DROP POLICY IF EXISTS view_owner_reads ON public.leave_balances;
CREATE POLICY view_owner_reads ON public.leave_balances FOR SELECT TO hr_view_owner USING (true);

CREATE OR REPLACE FUNCTION chatbot.is_hr() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT coalesce(chatbot.current_user_role() = 'hr_admin' AND chatbot.current_employee_id() IS NOT NULL, false) $$;

-- Direct and indirect reports. Empty unless the user is a manager.
CREATE OR REPLACE FUNCTION chatbot.my_reports() RETURNS SETOF integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
    WITH RECURSIVE team AS (
        SELECT e.employee_id FROM public.employees e
        WHERE e.manager_id = chatbot.current_employee_id() AND chatbot.current_user_role() = 'manager'
        UNION
        SELECT e.employee_id FROM public.employees e JOIN team t ON e.manager_id = t.employee_id
    )
    SELECT employee_id FROM team
$$;

CREATE OR REPLACE FUNCTION chatbot.may_read(person integer) RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT chatbot.is_hr() OR coalesce(person = chatbot.current_employee_id(), false)
          OR person IN (SELECT chatbot.my_reports()) $$;

-- The definer function must run as the limited owner, not as the administrator.
GRANT CREATE ON SCHEMA chatbot TO hr_view_owner;
ALTER FUNCTION chatbot.my_reports() OWNER TO hr_view_owner;
REVOKE CREATE ON SCHEMA chatbot FROM hr_view_owner;
REVOKE ALL ON FUNCTION chatbot.my_reports() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION chatbot.my_reports() TO chatbot_ro, hr_view_owner;

DROP VIEW IF EXISTS hr.sites, hr.departments, hr.job_positions, hr.salary_grid, hr.employees, hr.salaries,
    hr.leave_types, hr.leave_requests, hr.leave_balances, hr.trainings, hr.training_enrollments,
    hr.performance_reviews, hr.job_postings, hr.applications, hr.my_profile, hr.current_salaries, hr.turnover;

-- Reference data: any identified user.
CREATE VIEW hr.sites WITH (security_barrier) AS
    SELECT * FROM public.sites WHERE chatbot.current_employee_id() IS NOT NULL;
CREATE VIEW hr.departments WITH (security_barrier) AS
    SELECT * FROM public.departments WHERE chatbot.current_employee_id() IS NOT NULL;
CREATE VIEW hr.job_positions WITH (security_barrier) AS
    SELECT * FROM public.job_positions WHERE chatbot.current_employee_id() IS NOT NULL;
CREATE VIEW hr.salary_grid WITH (security_barrier) AS
    SELECT * FROM public.salary_grid WHERE chatbot.current_employee_id() IS NOT NULL;
CREATE VIEW hr.leave_types WITH (security_barrier) AS
    SELECT * FROM public.leave_types WHERE chatbot.current_employee_id() IS NOT NULL;
CREATE VIEW hr.trainings WITH (security_barrier) AS
    SELECT * FROM public.trainings WHERE chatbot.current_employee_id() IS NOT NULL;
CREATE VIEW hr.job_postings WITH (security_barrier) AS
    SELECT * FROM public.job_postings WHERE chatbot.current_employee_id() IS NOT NULL;
CREATE VIEW hr.applications WITH (security_barrier) AS
    SELECT * FROM public.applications WHERE chatbot.is_hr();

-- Directory for everyone. People who left are visible to HR only. The columns that are not directory
-- information (gender, dates, contract, working time) are empty for colleagues unless the user is HR.
-- There is no status column: "on_leave" is private, and termination_date says who is still employed.
CREATE VIEW hr.employees WITH (security_barrier) AS
    SELECT e.employee_id, e.employee_code, e.first_name, e.last_name, e.work_email,
           CASE WHEN o.own THEN e.gender END AS gender,
           CASE WHEN o.own THEN e.birth_date END AS birth_date,
           CASE WHEN o.own THEN e.hire_date END AS hire_date,
           e.termination_date,
           CASE WHEN o.own THEN e.termination_reason END AS termination_reason,
           CASE WHEN o.own THEN e.contract_type END AS contract_type,
           e.department_id, e.position_id, e.manager_id, e.site_id,
           CASE WHEN o.own THEN e.work_mode END AS work_mode,
           CASE WHEN o.own THEN e.fte END AS fte
    FROM public.employees e
    CROSS JOIN LATERAL (SELECT chatbot.is_hr()
                               OR coalesce(e.employee_id = chatbot.current_employee_id(), false) AS own) o
    WHERE o.own OR (e.termination_date IS NULL AND chatbot.current_employee_id() IS NOT NULL);

-- Personal records: own rows, all rows for HR, and the team's rows for a manager except salaries.
CREATE VIEW hr.salaries WITH (security_barrier) AS
    SELECT * FROM public.salaries s WHERE chatbot.is_hr() OR s.employee_id = chatbot.current_employee_id();
-- Rule R4: the latest salary already in effect on the reference date. Shorter to write than a subquery.
CREATE VIEW hr.current_salaries WITH (security_barrier) AS
    SELECT DISTINCT ON (s.employee_id) s.employee_id, s.base_salary, s.bonus_target_pct, s.effective_date
    FROM public.salaries s
    WHERE (chatbot.is_hr() OR s.employee_id = chatbot.current_employee_id()) AND s.effective_date <= DATE '2026-12-01'
    ORDER BY s.employee_id, s.effective_date DESC;
CREATE VIEW hr.leave_requests WITH (security_barrier) AS
    SELECT * FROM public.leave_requests l WHERE chatbot.may_read(l.employee_id);
CREATE VIEW hr.leave_balances WITH (security_barrier) AS
    SELECT * FROM public.leave_balances b WHERE chatbot.may_read(b.employee_id);
CREATE VIEW hr.training_enrollments WITH (security_barrier) AS
    SELECT * FROM public.training_enrollments t WHERE chatbot.may_read(t.employee_id);
CREATE VIEW hr.performance_reviews WITH (security_barrier) AS
    SELECT * FROM public.performance_reviews r WHERE chatbot.may_read(r.employee_id);

-- Rule R8: departures of the year divided by the headcount on January 1st. A small model gets this wrong too often.
CREATE VIEW hr.turnover WITH (security_barrier) AS
    SELECT y.year, count(*) FILTER (WHERE extract(year FROM e.termination_date) = y.year) AS departures,
           count(*) FILTER (WHERE e.hire_date <= make_date(y.year, 1, 1) AND (e.termination_date IS NULL
                            OR e.termination_date > make_date(y.year, 1, 1))) AS headcount_january_1,
           round(100.0 * count(*) FILTER (WHERE extract(year FROM e.termination_date) = y.year)
                 / nullif(count(*) FILTER (WHERE e.hire_date <= make_date(y.year, 1, 1) AND (e.termination_date IS NULL
                            OR e.termination_date > make_date(y.year, 1, 1))), 0), 1) AS turnover_pct
    FROM public.employees e CROSS JOIN generate_series(2015, 2026) AS y(year)
    WHERE chatbot.is_hr()
    GROUP BY y.year;

-- One row about the person asking, used to apply a policy to their situation.
CREATE VIEW hr.my_profile WITH (security_barrier) AS
    SELECT e.hire_date, e.contract_type, p.title AS job_title, p.job_family, p.grade, g.status_label,
           p.is_manager, d.name AS department, s.name AS site, s.country, e.work_mode, e.fte
    FROM public.employees e
    JOIN public.job_positions p ON p.position_id = e.position_id
    JOIN public.salary_grid g ON g.grade = p.grade
    JOIN public.departments d ON d.department_id = e.department_id
    JOIN public.sites s ON s.site_id = e.site_id
    WHERE e.employee_id = chatbot.current_employee_id();

DO $$
DECLARE name text;
BEGIN
    FOR name IN SELECT viewname FROM pg_views WHERE schemaname = 'hr' LOOP
        EXECUTE format('ALTER VIEW hr.%I OWNER TO hr_view_owner', name);
        EXECUTE format('GRANT SELECT ON hr.%I TO chatbot_ro', name);
    END LOOP;
END
$$;
REVOKE CREATE ON SCHEMA hr FROM hr_view_owner;
