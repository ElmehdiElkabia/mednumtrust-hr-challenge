-- 0200 — Per-database identity signing key. Runs as osiris_admin, once.
--
-- secure.set_identity() signs (employee_id, role, transaction start time) with
-- this key and stores the signature in a transaction-local setting. The secure
-- views recompute the signature; any identity that was not set through
-- secure.set_identity() in the CURRENT transaction (for example a forged
-- `SET LOCAL osiris.role = ...`) yields zero rows.
-- Only osiris_admin (the view owner) and superusers can read the key.

CREATE TABLE secure_internal.identity_key (
  singleton  boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  secret     text NOT NULL CHECK (length(secret) >= 64),
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO secure_internal.identity_key (secret)
VALUES (encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex')
        || encode(sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'));

REVOKE ALL ON TABLE secure_internal.identity_key FROM PUBLIC;
