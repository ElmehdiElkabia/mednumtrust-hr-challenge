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
--   * The employee must exist and the role must be one of the three roles.
--   * Set once per transaction: a different identity in the same transaction
--     raises an error (protects pooled connections from mixed identities).
--   * The identity is signed with secure_internal.identity_key and the start
--     time of the current transaction; the secure views ignore any identity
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
  v_secret text;
  v_existing record;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('employee', 'manager', 'hr_admin') THEN
    RAISE EXCEPTION 'osiris: invalid role' USING ERRCODE = '22023';
  END IF;
  IF p_employee_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.employee_id = p_employee_id) THEN
    RAISE EXCEPTION 'osiris: unknown employee' USING ERRCODE = '22023';
  END IF;

  SELECT ci.employee_id, ci.role INTO v_existing FROM secure_internal.current_identity ci;
  IF FOUND THEN
    IF v_existing.employee_id = p_employee_id AND v_existing.role = p_role THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'osiris: identity already set for this transaction' USING ERRCODE = '42501';
  END IF;

  SELECT k.secret INTO STRICT v_secret FROM secure_internal.identity_key k;

  PERFORM set_config('osiris.employee_id', p_employee_id::text, true);
  PERFORM set_config('osiris.role', p_role, true);
  PERFORM set_config('osiris.identity_signature',
    encode(sha256(convert_to(concat_ws(':',
      v_secret, p_employee_id::text, p_role,
      extract(epoch FROM transaction_timestamp())::text), 'UTF8')), 'hex'),
    true);
END
$fn$;

COMMENT ON FUNCTION secure.set_identity(integer, text) IS
  'Sets the signed, transaction-local identity used by every secure view. Callable by osiris_web and osiris_ai only.';

REVOKE ALL ON FUNCTION secure.set_identity(integer, text) FROM PUBLIC;
