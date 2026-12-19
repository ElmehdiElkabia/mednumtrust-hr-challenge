-- Repeatable. Runs as osiris_admin.
-- Trusted, transaction-scoped identity.
--
-- Usage (apps/web and apps/agents), always inside an explicit transaction:
--   BEGIN;
--   SELECT secure.set_identity(<employee_id>, '<employee|manager|hr_admin>');
--   ... queries on secure.* ...
--   COMMIT;   -- or ROLLBACK; the identity disappears with the transaction
--
-- Guarantees:
--   * Only osiris_web and osiris_ai may call it (osiris_reader may not).
--   * The employee must be active or on leave and the role must be one of the three roles.
--   * Set once per transaction: a different identity in the same transaction
--     raises an error (protects pooled connections from mixed identities).
--   * The identity is signed with secure_internal.identity_key and the ID
--     of the current transaction; the secure views ignore any identity
--     setting that was not produced here in this transaction.
--   * Called outside a transaction block, the identity lasts for that single
--     statement only, so later statements see no identity (fail closed).

CREATE OR REPLACE FUNCTION secure.set_identity(p_employee_id integer, p_role text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  v_existing record;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('employee', 'manager', 'hr_admin') THEN
    RAISE EXCEPTION 'osiris: invalid role' USING ERRCODE = '22023';
  END IF;
  IF p_employee_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM secure_internal.eligible_employees e WHERE e.employee_id = p_employee_id) THEN
    RAISE EXCEPTION 'osiris: unknown employee or inactive employment' USING ERRCODE = '22023';
  END IF;

  SELECT ci.employee_id, ci.role INTO v_existing FROM secure_internal.current_identity ci;
  IF FOUND THEN
    IF v_existing.employee_id = p_employee_id AND v_existing.role = p_role THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'osiris: identity already set for this transaction' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('osiris.employee_id', p_employee_id::text, true);
  PERFORM set_config('osiris.role', p_role, true);
  PERFORM set_config('osiris.identity_signature',
    secure_internal.identity_mac(p_employee_id::text, p_role, pg_current_xact_id()),
    true);
  IF NOT EXISTS (SELECT FROM secure_internal.current_identity) THEN
    RAISE EXCEPTION 'osiris: identity verification failed' USING ERRCODE = '42501';
  END IF;
END
$fn$;

COMMENT ON FUNCTION secure.set_identity(integer, text) IS
  'Sets the signed, transaction-local identity used by every secure view. Callable by osiris_web and osiris_ai only.';

REVOKE ALL ON FUNCTION secure.set_identity(integer, text) FROM PUBLIC;

-- Trusted AI pool only. Sign the current verified caller for the transaction
-- already opened on the independent reader connection.
CREATE OR REPLACE FUNCTION secure.reader_signature(p_reader_xid xid8)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  v_signature text;
BEGIN
  SELECT secure_internal.identity_mac(me.employee_id::text, me.role, p_reader_xid)
  INTO v_signature
  FROM secure_internal.current_identity me;
  IF v_signature IS NULL THEN
    RAISE EXCEPTION 'osiris: missing authorization context' USING ERRCODE = '42501';
  END IF;
  RETURN v_signature;
END
$fn$;

-- Reader pool only. This function cannot sign claims. Verify through the same
-- view used for access control, rolling back the local settings on failure.
CREATE OR REPLACE FUNCTION secure.bind_reader_identity(
  p_employee_id integer, p_role text, p_signature text
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
BEGIN
  IF session_user <> 'osiris_reader' OR current_setting('transaction_read_only') <> 'on'
     OR EXISTS (SELECT FROM secure_internal.current_identity) THEN
    RAISE EXCEPTION 'osiris: expected a fresh read-only reader transaction' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('osiris.employee_id', p_employee_id::text, true);
  PERFORM set_config('osiris.role', p_role, true);
  PERFORM set_config('osiris.identity_signature', p_signature, true);
  IF NOT EXISTS (SELECT FROM secure_internal.current_identity) THEN
    RAISE EXCEPTION 'osiris: invalid reader authorization' USING ERRCODE = '42501';
  END IF;
END
$fn$;
