-- Permissions for the chatbot. Safe to run repeatedly: it always returns to the same known state.
-- Roles chatbot_ro, knowledge_writer and hr_view_owner are created by scripts/setup_database.py.

-- Nobody connects by default; only the two application roles may.
DO $$
BEGIN
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO chatbot_ro, knowledge_writer', current_database());
END
$$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO chatbot_ro, knowledge_writer, hr_view_owner;

-- Both application roles read or write vectors: they need the schema of the extension (see 001).
DO $$
DECLARE
    vector_schema text := (SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
                           WHERE e.extname = 'vector');
BEGIN
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO chatbot_ro, knowledge_writer', vector_schema);
    EXECUTE format('ALTER ROLE chatbot_ro SET search_path = public, %I', vector_schema);
    EXECUTE format('ALTER ROLE knowledge_writer SET search_path = public, %I', vector_schema);
END
$$;

-- Start from zero on every existing table. 003 re-grants the document tables.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, chatbot_ro, knowledge_writer, hr_view_owner;

ALTER ROLE chatbot_ro SET default_transaction_read_only = on;

-- The identity of each transaction is set with set_config (see connection.py). A database shared with the
-- platform revokes set_config from PUBLIC, so the chatbot account gets it by name. No effect elsewhere.
GRANT EXECUTE ON FUNCTION pg_catalog.set_config(text, text, boolean) TO chatbot_ro;

-- PostgreSQL lets every role create large objects by default.
REVOKE EXECUTE ON FUNCTION lo_creat(integer), lo_create(oid), lo_from_bytea(oid, bytea) FROM PUBLIC;

-- Identity of the current user, set per transaction by the application (see connection.py).
CREATE SCHEMA IF NOT EXISTS chatbot;
REVOKE ALL ON SCHEMA chatbot FROM PUBLIC;
GRANT USAGE ON SCHEMA chatbot TO chatbot_ro, hr_view_owner;

CREATE OR REPLACE FUNCTION chatbot.current_employee_id() RETURNS integer
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.employee_id', true), '')::integer $$;

CREATE OR REPLACE FUNCTION chatbot.current_user_role() RETURNS text
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.user_role', true), '') $$;

-- Company headcount without exposing the employees table.
-- The view owner can read only two columns of employees; chatbot_ro can read the view only.
GRANT SELECT (employee_id, termination_date) ON public.employees TO hr_view_owner;

GRANT CREATE ON SCHEMA chatbot TO hr_view_owner;

CREATE OR REPLACE VIEW chatbot.active_employee_count AS
SELECT count(*)::integer AS active_employees
FROM public.employees
WHERE termination_date IS NULL                 -- rule R1
HAVING count(*) >= 5;                          -- aggregates on fewer than 5 people are forbidden

ALTER VIEW chatbot.active_employee_count OWNER TO hr_view_owner;
REVOKE CREATE ON SCHEMA chatbot FROM hr_view_owner;

-- Leave balances: each user sees only their own rows.
ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS own_leave_balances ON public.leave_balances;
CREATE POLICY own_leave_balances ON public.leave_balances
    FOR SELECT TO chatbot_ro
    USING (employee_id = chatbot.current_employee_id());

GRANT SELECT ON public.leave_balances, public.leave_types TO chatbot_ro;

-- security_invoker: the view runs with the caller's rights, so the policy above applies.
CREATE OR REPLACE VIEW chatbot.my_leave_balances
WITH (security_invoker = true, security_barrier = true) AS
SELECT lb.year,
       lb.leave_type_code,
       lt.label,
       lb.accrued_days + lb.carried_over_days - lb.taken_days AS remaining_days   -- rule R9
FROM public.leave_balances lb
JOIN public.leave_types lt ON lt.leave_type_code = lb.leave_type_code;

GRANT SELECT ON chatbot.active_employee_count, chatbot.my_leave_balances TO chatbot_ro;
