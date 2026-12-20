-- =============================================================================
-- OSIRIS bootstrap (cluster/database level). Runs as the bootstrap superuser on
-- EVERY init, inside the single init transaction. Must stay idempotent.
--
-- Expects psql variables (loaded by init.sh with \getenv, never on argv):
--   osiris_web_password, osiris_ai_password, osiris_reader_password, osiris_ingestion_password
-- =============================================================================

-- --- Roles ------------------------------------------------------------------
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['osiris_admin', 'osiris_web', 'osiris_ai', 'osiris_ingestion', 'osiris_reader'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    END IF;
  END LOOP;
END
$$;

-- Owner of every OSIRIS object. Never used by a runtime service, cannot log in.
ALTER ROLE osiris_admin NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;

-- Runtime login roles: no superuser, no RLS bypass, no ownership, no inheritance.
ALTER ROLE osiris_web       LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 40;
ALTER ROLE osiris_ai        LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 40;
ALTER ROLE osiris_ingestion LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 10;
ALTER ROLE osiris_web       PASSWORD :'osiris_web_password';
ALTER ROLE osiris_ai        PASSWORD :'osiris_ai_password';
ALTER ROLE osiris_ingestion PASSWORD :'osiris_ingestion_password';

-- Use a separate login. RESET ROLE must never restore a trusted session user.
ALTER ROLE osiris_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 20;
ALTER ROLE osiris_reader PASSWORD :'osiris_reader_password';
ALTER ROLE osiris_reader SET default_transaction_read_only = on;
ALTER ROLE osiris_reader SET search_path = secure;
ALTER ROLE osiris_reader SET statement_timeout = '5s';
ALTER ROLE osiris_reader SET idle_in_transaction_session_timeout = '15s';
-- Upgrade existing volumes that allowed the AI login to assume the reader.
REVOKE osiris_reader FROM osiris_ai;

-- Convenience defaults only. Security never depends on search_path.
ALTER ROLE osiris_web       SET search_path = app, extensions;
ALTER ROLE osiris_ai        SET search_path = secure, extensions;
ALTER ROLE osiris_ingestion SET search_path = knowledge, extensions;
ALTER ROLE osiris_web       SET statement_timeout = '15s';
ALTER ROLE osiris_ai        SET statement_timeout = '30s';
ALTER ROLE osiris_web       SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE osiris_ai        SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE osiris_ingestion SET idle_in_transaction_session_timeout = '300s';

-- --- Database-level privileges ---------------------------------------------
DO $$
BEGIN
  -- No CONNECT/TEMP for PUBLIC: unknown roles cannot connect, nobody but the
  -- owner role can create temporary tables.
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT, CREATE ON DATABASE %I TO osiris_admin', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO osiris_web, osiris_ai, osiris_reader, osiris_ingestion', current_database());
END
$$;

-- The original HRIS tables live in "public". Only the owner role may use it;
-- runtime roles reach HRIS data exclusively through the "secure" views.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO osiris_admin;

-- --- Extensions --------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions AUTHORIZATION osiris_admin;
COMMENT ON SCHEMA extensions IS 'PostgreSQL extensions (pgvector). Owner: Developer 1.';
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- --- Identity hardening -----------------------------------------------------
-- Only trusted code may change settings: generated SQL (osiris_reader) must not
-- be able to rewrite its identity GUCs with set_config() or through the
-- pg_settings update rule. secure.set_identity() runs as osiris_admin.
REVOKE EXECUTE ON FUNCTION pg_catalog.set_config(text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pg_catalog.set_config(text, text, boolean) TO osiris_admin;
REVOKE UPDATE ON pg_catalog.pg_settings FROM PUBLIC;

-- --- Migration ledger ---------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS osiris_meta AUTHORIZATION osiris_admin;
COMMENT ON SCHEMA osiris_meta IS 'OSIRIS migration ledger. Owner: Developer 1.';
CREATE TABLE IF NOT EXISTS osiris_meta.schema_migrations (
  version     text PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('versioned', 'repeatable')),
  script      text NOT NULL,
  checksum    text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
  applied_at  timestamptz NOT NULL DEFAULT now(),
  applied_by  text NOT NULL DEFAULT current_user
);
ALTER TABLE osiris_meta.schema_migrations OWNER TO osiris_admin;
