-- Repeatable. Runs as osiris_admin (owner of every OSIRIS object).
-- Least-privilege grants for runtime roles. Re-applied when this file changes
-- and after every new versioned migration.
--
--   role              | reads                                   | writes
--   ------------------+-----------------------------------------+-------------------------------
--   osiris_web        | secure.*, knowledge.*, learning.*,      | app.*, monitoring.*, evaluation.*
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

-- --- extensions (pgvector types and operators) --------------------------------
GRANT USAGE ON SCHEMA extensions TO osiris_web, osiris_ai, osiris_ingestion;

-- --- Developer 1 schemas: app, monitoring, evaluation -----------------------
GRANT USAGE ON SCHEMA app, monitoring, evaluation TO osiris_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app, monitoring, evaluation TO osiris_web;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app, monitoring, evaluation TO osiris_web;
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin IN SCHEMA app, monitoring, evaluation
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO osiris_web;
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
