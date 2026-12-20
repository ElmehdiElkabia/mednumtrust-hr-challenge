-- Statistics for employees and managers. Access rule: at least five people behind every number.

-- The only place where the limit is written. nl2sql/groups.py adds this check to every generated statistic.
CREATE OR REPLACE FUNCTION chatbot.enough_people(people bigint) RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT chatbot.is_hr() OR coalesce(people >= 5, false) $$;

-- The average salary of a manager's own team: one number, never the salaries behind it.
-- Rules R4 (salary in effect on the reference date), R5 (CDI and CDD only) and R12 (active direct reports).
-- The identity comes from the transaction. No row for another role or a team that is too small.
CREATE OR REPLACE VIEW hr.my_team_salary WITH (security_barrier) AS
    SELECT round(avg(current_salary.base_salary), 0) AS average_salary
    FROM public.employees e
    CROSS JOIN LATERAL (
        SELECT s.base_salary FROM public.salaries s
        WHERE s.employee_id = e.employee_id AND s.effective_date <= DATE '2026-12-01'
        ORDER BY s.effective_date DESC LIMIT 1) current_salary
    WHERE chatbot.current_user_role() = 'manager'
      AND e.manager_id = chatbot.current_employee_id()
      AND e.termination_date IS NULL AND e.contract_type IN ('CDI', 'CDD')
    HAVING count(DISTINCT e.employee_id) >= 5;

GRANT CREATE ON SCHEMA hr TO hr_view_owner;
ALTER VIEW hr.my_team_salary OWNER TO hr_view_owner;
REVOKE CREATE ON SCHEMA hr FROM hr_view_owner;
GRANT SELECT ON hr.my_team_salary TO chatbot_ro;
