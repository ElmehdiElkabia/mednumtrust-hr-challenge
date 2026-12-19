-- Repeatable (re-applied when its checksum changes). Runs as osiris_admin.
-- Private helpers used by every secure view. Not granted to any runtime role.
--
-- Views are owned by osiris_admin and are NOT security_invoker: table access
-- inside them is checked against the owner, so runtime roles never need any
-- privilege on public.* or secure_internal.*. Only built-in functions that
-- PUBLIC may execute are used inline (no custom function calls).

-- Current identity: exactly one row when the transaction carries a valid,
-- signed identity set by secure.set_identity(); zero rows otherwise.
CREATE OR REPLACE VIEW secure_internal.current_identity WITH (security_barrier = true) AS
WITH claims AS (
  SELECT NULLIF(current_setting('osiris.employee_id', true), '')        AS employee_id_text,
         NULLIF(current_setting('osiris.role', true), '')               AS role,
         NULLIF(current_setting('osiris.identity_signature', true), '') AS signature
)
SELECT CASE WHEN c.employee_id_text ~ '^[1-9][0-9]{0,8}$' THEN c.employee_id_text::integer END AS employee_id,
       c.role
FROM claims c
CROSS JOIN secure_internal.identity_key k
WHERE c.employee_id_text ~ '^[1-9][0-9]{0,8}$'
  AND c.role IN ('employee', 'manager', 'hr_admin')
  AND c.signature = encode(sha256(convert_to(concat_ws(':',
        k.secret, c.employee_id_text, c.role,
        extract(epoch FROM transaction_timestamp())::text), 'UTF8')), 'hex');

COMMENT ON VIEW secure_internal.current_identity IS
  'One row (employee_id, role) when a valid signed identity was set in this transaction by secure.set_identity(); otherwise empty (fail closed).';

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
