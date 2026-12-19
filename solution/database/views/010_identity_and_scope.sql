-- Repeatable (re-applied when its checksum changes). Runs as osiris_admin.
-- The signing function is private to the owner. An xid8 identifies one
-- top-level transaction, including across backend and pool reuse.
CREATE OR REPLACE FUNCTION secure_internal.identity_mac(
  p_employee_id text, p_role text, p_xid xid8
) RETURNS text
LANGUAGE sql STABLE STRICT
BEGIN ATOMIC
  SELECT encode(extensions.hmac(p_employee_id || ':' || p_role || ':' || p_xid::text,
                                k.secret, 'sha256'), 'hex')
  FROM secure_internal.identity_key k;
END;

-- R1 applies to the caller, never to the historical rows they may inspect.
CREATE OR REPLACE VIEW secure_internal.eligible_employees AS
SELECT employee_id FROM public.employees
WHERE termination_date IS NULL AND status IN ('active', 'on_leave');

-- Return only the verified caller. A single-row function scan keeps the
-- authorization lookup out of per-salary loops in correlated queries.
CREATE OR REPLACE FUNCTION secure_internal.verified_identity()
RETURNS TABLE(employee_id integer, role text)
LANGUAGE sql STABLE ROWS 1 SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
WITH claims AS (
  SELECT current_setting('osiris.employee_id', true) AS employee_id_text,
         current_setting('osiris.role', true) AS role,
         current_setting('osiris.identity_signature', true) AS signature
)
SELECT e.employee_id, c.role
FROM claims c
JOIN secure_internal.eligible_employees e ON e.employee_id::text = c.employee_id_text
WHERE c.role IN ('employee', 'manager', 'hr_admin')
  AND (session_user <> 'osiris_reader' OR current_setting('transaction_read_only') = 'on')
  AND c.signature = secure_internal.identity_mac(
        c.employee_id_text, c.role, pg_current_xact_id_if_assigned());
$fn$;

CREATE OR REPLACE VIEW secure_internal.current_identity WITH (security_barrier = true) AS
SELECT employee_id, role FROM secure_internal.verified_identity();

COMMENT ON VIEW secure_internal.current_identity IS
  'One eligible caller with a valid signature for this transaction, otherwise empty.';

-- Personal-data scope (business_rules.md access matrix):
--   every role   -> own record
--   manager      -> direct AND indirect reports (whole reporting tree)
--   hr_admin     -> everyone
-- The role always comes from the signed identity, never from HRIS data: an
-- employee who manages people but is authenticated as "employee" sees only
-- their own records.
CREATE OR REPLACE VIEW secure_internal.personal_scope WITH (security_barrier = true) AS
WITH RECURSIVE me AS (
  SELECT employee_id, role FROM secure_internal.current_identity
),
reports(employee_id) AS (
  SELECT e.employee_id
  FROM public.employees e
  JOIN me ON me.role = 'manager' AND e.manager_id = me.employee_id
  UNION
  SELECT e.employee_id
  FROM public.employees e
  JOIN reports r ON e.manager_id = r.employee_id
)
SELECT employee_id FROM me
UNION
SELECT employee_id FROM reports
UNION
SELECT e.employee_id FROM public.employees e JOIN me ON me.role = 'hr_admin';

COMMENT ON VIEW secure_internal.personal_scope IS
  'Employee ids whose personal records (leave, trainings, reviews) the current identity may read.';

-- Employee-row access for the current identity (single policy source for
-- secure.employees and secure.employee_directory). Three tiers:
--   in_directory    -> current staff (R1, termination_date IS NULL): name,
--                      title, department, site, work e-mail, manager are
--                      public to every role (business_rules.md "Directory")
--   work_record     -> personal_scope (self, direct + indirect reports for
--                      managers, everyone for hr_admin): employment terms
--                      (hire/termination dates, contract, work mode, FTE, status)
--   personal_record -> self or hr_admin only: gender, birth date,
--                      termination reason (not needed to manage a team)
-- Empty without a valid identity (fail closed).
CREATE OR REPLACE VIEW secure_internal.employee_access WITH (security_barrier = true) AS
SELECT e.employee_id,
       (e.termination_date IS NULL)                             AS in_directory,
       (ps.employee_id IS NOT NULL)                             AS work_record,
       (me.role = 'hr_admin' OR e.employee_id = me.employee_id) AS personal_record
FROM public.employees e
CROSS JOIN secure_internal.current_identity me
LEFT JOIN secure_internal.personal_scope ps ON ps.employee_id = e.employee_id;

COMMENT ON VIEW secure_internal.employee_access IS
  'Per employee row: in_directory (current staff), work_record (in personal_scope), personal_record (self or hr_admin) for the current identity.';

-- Explicit refusal for a masked value. secure.employees calls it instead of
-- returning NULL, so a query that uses a column the caller may not see fails
-- with SQLSTATE 42501 instead of silently computing over partial data
-- (e.g. "how many colleagues work remotely" counting only the caller's row).
-- p_employee_id is never shown; it makes the call row-dependent so the
-- planner never evaluates it ahead of time (STABLE + non-constant argument),
-- and unused view columns are still pruned without evaluating it.
CREATE OR REPLACE FUNCTION secure_internal.restricted_value(p_column text, p_employee_id integer)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'OSIRIS_RESTRICTED: employees.% is not available for employees outside your personal scope', p_column
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Do not answer from partial data. Directory: secure.employee_directory. Statistics: secure.workforce_summary, secure.workforce_history, secure.team_salary_summary.';
END
$$;

COMMENT ON FUNCTION secure_internal.restricted_value(text, integer) IS
  'Always raises 42501 OSIRIS_RESTRICTED. Used by secure.employees in place of a masked value.';
