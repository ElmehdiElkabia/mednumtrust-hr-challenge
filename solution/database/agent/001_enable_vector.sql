CREATE EXTENSION IF NOT EXISTS vector;

-- A database shared with the platform already has the extension, in the schema "extensions".
-- The next migrations of this session must find the type wherever it is.
SELECT set_config('search_path', format('public, %I', n.nspname), false)
FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
WHERE e.extname = 'vector';
