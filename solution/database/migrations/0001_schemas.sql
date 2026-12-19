-- 0001 — OSIRIS schemas and ownership. Runs as osiris_admin.
-- Ownership of the CONTENT of each schema is documented in docs/database.md.
-- AI-owned schemas are created empty: their tables come from Developer 2's
-- migrations (range 0500–0999) once the contract is agreed.

CREATE SCHEMA app;
COMMENT ON SCHEMA app IS 'Application data: sessions, conversations, messages, feedback, preferences. Owner: Developer 1 (apps/web).';

CREATE SCHEMA secure;
COMMENT ON SCHEMA secure IS 'Authorized HRIS access: protected views with the same names as the core tables, plus secure.set_identity(). Owner: Developer 1.';

CREATE SCHEMA secure_internal;
COMMENT ON SCHEMA secure_internal IS 'Private helpers for the secure views (identity check, reporting scope, identity key). No runtime role has access. Owner: Developer 1.';

CREATE SCHEMA knowledge;
COMMENT ON SCHEMA knowledge IS 'Document knowledge: documents, chunks, embeddings, tables extracted from documents. Owner: Developer 2 (apps/agents).';

CREATE SCHEMA nl2sql;
COMMENT ON SCHEMA nl2sql IS 'Datrics NL2SQL knowledge base: table docs, entities, examples, paraphrases, rules. Owner: Developer 2.';

CREATE SCHEMA learning;
COMMENT ON SCHEMA learning IS 'Validated corrections and learned knowledge from POST /feedback. Owner: Developer 2.';

CREATE SCHEMA monitoring;
COMMENT ON SCHEMA monitoring IS 'Sanitized interaction metrics and traces (no raw PII). Owner: Developer 1.';

CREATE SCHEMA evaluation;
COMMENT ON SCHEMA evaluation IS 'Official and internal evaluation runs and per-item results. Owner: Developer 1.';

-- Functions created by the owner role are not executable by PUBLIC by default.
ALTER DEFAULT PRIVILEGES FOR ROLE osiris_admin REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
