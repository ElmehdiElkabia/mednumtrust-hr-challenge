-- Repeatable. Runs as osiris_admin (owner of every OSIRIS object).
-- Least-privilege grants for runtime roles. Re-applied when this file changes
-- and after every new versioned migration.
--
--   role              | reads                                   | writes
--   ------------------+-----------------------------------------+-------------------------------
--   osiris_web        | secure.*, knowledge.*, learning.*,      | app.* (no DELETE), monitoring.* (SELECT, INSERT), evaluation.*
--                     | osiris_meta.schema_migrations           |
--   osiris_ai         | secure.*, knowledge.*, nl2sql.*         | learning.*
--   osiris_ingestion  | knowledge.*, nl2sql.*                   | knowledge.*, nl2sql.*
--   osiris_reader     | secure.* (SELECT only)                  | nothing
--
-- Nobody but osiris_admin has any privilege on public.* (core HRIS tables) or
-- secure_internal.*. Runtime roles never get CREATE on any schema: tables are
-- created by migrations only.

-- --- Defensive revokes ---------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, osiris_web, osiris_ai, osiris_ingestion, osiris_reader;
REVOKE ALL ON SCHEMA secure_internal FROM PUBLIC, osiris_web, osiris_ai, osiris_ingestion, osiris_reader;
REVOKE ALL ON ALL TABLES IN SCHEMA secure_internal FROM PUBLIC, osiris_web, osiris_ai, osiris_ingestion, osiris_reader;
REVOKE CREATE ON SCHEMA app, secure, knowledge, nl2sql, learning, monitoring, evaluation, extensions, osiris_meta
  FROM PUBLIC, osiris_web, osiris_ai, osiris_ingestion, osiris_reader;

-- --- secure: protected HRIS interface -------------------------------------
GRANT USAGE ON SCHEMA secure TO osiris_web, osiris_ai, osiris_reader;
REVOKE ALL ON ALL TABLES IN SCHEMA secure FROM PUBLIC, osiris_web, osiris_ai, osiris_ingestion, osiris_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA secure TO osiris_web, osiris_ai, osiris_reader;
REVOKE ALL ON FUNCTION secure.set_identity(integer, text) FROM PUBLIC, osiris_reader, osiris_ingestion;
GRANT EXECUTE ON FUNCTION secure.set_identity(integer, text) TO osiris_web, osiris_ai;
REVOKE ALL ON FUNCTION secure.reader_signature(xid8) FROM PUBLIC, osiris_reader, osiris_web, osiris_ingestion;
GRANT EXECUTE ON FUNCTION secure.reader_signature(xid8) TO osiris_ai;
REVOKE ALL ON FUNCTION secure.bind_reader_identity(integer, text, text) FROM PUBLIC, osiris_ai, osiris_web, osiris_ingestion;
GRANT EXECUTE ON FUNCTION secure.bind_reader_identity(integer, text, text) TO osiris_reader;
-- View functions require EXECUTE even without schema USAGE. Only the
-- verifier can run for callers. Signing remains private to the owner.
REVOKE ALL ON FUNCTION secure_internal.identity_mac(text, text, xid8)
  FROM PUBLIC, osiris_web, osiris_ai, osiris_reader, osiris_ingestion;
REVOKE ALL ON FUNCTION secure_internal.verified_identity() FROM PUBLIC, osiris_ingestion;
GRANT EXECUTE ON FUNCTION secure_internal.verified_identity() TO osiris_web, osiris_ai, osiris_reader;
-- Called inside secure.employees (views run functions with the caller's
-- EXECUTE privilege). It only raises 42501; no schema USAGE is granted.
REVOKE ALL ON FUNCTION secure_internal.restricted_value(text, integer) FROM PUBLIC, osiris_ingestion;
GRANT EXECUTE ON FUNCTION secure_internal.restricted_value(text, integer) TO osiris_web, osiris_ai, osiris_reader;

-- --- extensions (pgvector types and operators) --------------------------------
GRANT USAGE ON SCHEMA extensions TO osiris_web, osiris_ai, osiris_ingestion;

-- --- Developer 1 schemas: app, monitoring, evaluation -----------------------
-- app        : conversations, messages, preferences, feedback. No DELETE until a
--              conversation-management feature needs it (M1b).
-- monitoring : append-only telemetry (SELECT, INSERT).
-- evaluation : benchmark runs (full read/write).
-- No other runtime role (osiris_ai, osiris_reader, osiris_ingestion) may read
-- app or monitoring: private conversations never reach generated SQL.
GRANT USAGE ON SCHEMA app, monitoring, evaluation TO osiris_web;
REVOKE ALL ON SCHEMA app, monitoring, evaluation FROM PUBLIC, osiris_ai, osiris_reader, osiris_ingestion;
REVOKE ALL ON ALL TABLES IN SCHEMA app, monitoring, evaluation FROM PUBLIC, osiris_web, osiris_ai, osiris_reader, osiris_ingestion;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA app TO osiris_web;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA monitoring TO osiris_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA evaluation TO osiris_web;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app, monitoring, evaluation TO osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA app REVOKE DELETE ON TABLES FROM osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA app GRANT SELECT, INSERT, UPDATE ON TABLES TO osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA monitoring REVOKE UPDATE, DELETE ON TABLES FROM osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA monitoring GRANT SELECT, INSERT ON TABLES TO osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA evaluation GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA app, monitoring, evaluation
  GRANT USAGE, SELECT ON SEQUENCES TO osiris_web;

-- --- Developer 2 schemas: knowledge, nl2sql, learning -----------------------
GRANT USAGE ON SCHEMA knowledge, nl2sql TO osiris_ai, osiris_ingestion;
GRANT USAGE ON SCHEMA learning TO osiris_ai;
GRANT USAGE ON SCHEMA knowledge, learning TO osiris_web;

-- knowledge: written by ingestion, read by AI and web (knowledge explorer).
GRANT SELECT ON ALL TABLES IN SCHEMA knowledge TO osiris_ai, osiris_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA knowledge TO osiris_ingestion;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA knowledge TO osiris_ingestion;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA knowledge GRANT SELECT ON TABLES TO osiris_ai, osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA knowledge GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO osiris_ingestion;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA knowledge GRANT USAGE, SELECT ON SEQUENCES TO osiris_ingestion;

-- nl2sql: knowledge base trained offline by ingestion, read by AI.
GRANT SELECT ON ALL TABLES IN SCHEMA nl2sql TO osiris_ai;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA nl2sql TO osiris_ingestion;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA nl2sql TO osiris_ingestion;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA nl2sql GRANT SELECT ON TABLES TO osiris_ai;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA nl2sql GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO osiris_ingestion;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA nl2sql GRANT USAGE, SELECT ON SEQUENCES TO osiris_ingestion;

-- learning: validated corrections written by the AI service, readable by web (monitoring).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA learning TO osiris_ai;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA learning TO osiris_ai;
GRANT SELECT ON ALL TABLES IN SCHEMA learning TO osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA learning GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO osiris_ai;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA learning GRANT USAGE, SELECT ON SEQUENCES TO osiris_ai;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA learning GRANT SELECT ON TABLES TO osiris_web;

-- --- Migration ledger: read-only for the web health/version page --------------
GRANT USAGE ON SCHEMA osiris_meta TO osiris_web;
GRANT SELECT ON osiris_meta.schema_migrations TO osiris_web;
