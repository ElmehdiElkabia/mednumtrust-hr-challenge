-- Document storage for semantic search.
-- {embedding_dimension} is replaced by scripts/setup_database.py with the size measured
-- on the live embedding model, so the column always matches the model.

CREATE TABLE IF NOT EXISTS public.documents (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id   text NOT NULL,
    title       text NOT NULL,
    file_type   text NOT NULL,
    version     text NOT NULL,
    status      text NOT NULL CHECK (status IN ('published', 'archived', 'draft')),
    modified_at date,
    metadata    jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(metadata) = 'object'),
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (source_id, version)
);

-- Only one version of a source can be the current one.
CREATE UNIQUE INDEX IF NOT EXISTS documents_one_published_per_source
    ON public.documents (source_id) WHERE status = 'published';

CREATE TABLE IF NOT EXISTS public.document_chunks (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id bigint NOT NULL REFERENCES public.documents (id) ON DELETE CASCADE,
    content     text NOT NULL CHECK (btrim(content) <> ''),
    chunk_index integer NOT NULL CHECK (chunk_index >= 0),
    page_number integer CHECK (page_number IS NULL OR page_number >= 1),
    section     text,
    metadata    jsonb NOT NULL DEFAULT '{}',
    UNIQUE (document_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS public.embeddings (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    chunk_id        bigint NOT NULL REFERENCES public.document_chunks (id) ON DELETE CASCADE,
    embedding       vector({embedding_dimension}) NOT NULL,
    embedding_model text NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (chunk_id, embedding_model)
);

CREATE INDEX IF NOT EXISTS embeddings_model_idx ON public.embeddings (embedding_model);

-- No HNSW index on purpose: a corpus of a few hundred chunks is searched exactly and fast,
-- and an approximate index combined with row filters can drop results the user is allowed to see.

ALTER TABLE public.documents       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.embeddings      ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.documents, public.document_chunks, public.embeddings TO chatbot_ro;
GRANT SELECT, INSERT, UPDATE, DELETE
    ON public.documents, public.document_chunks, public.embeddings TO knowledge_writer;

-- A document is visible when it is published and the user's role is listed in allowed_roles.
-- A document without a proper allowed_roles list is visible to nobody (fail closed).
DROP POLICY IF EXISTS chatbot_read ON public.documents;
CREATE POLICY chatbot_read ON public.documents FOR SELECT TO chatbot_ro
    USING (status = 'published'
           AND jsonb_typeof(metadata -> 'allowed_roles') = 'array'
           AND coalesce((metadata -> 'allowed_roles') ? chatbot.current_user_role(), false));

-- Chunks and embeddings follow the visibility of their document (each subquery is itself filtered).
DROP POLICY IF EXISTS chatbot_read ON public.document_chunks;
CREATE POLICY chatbot_read ON public.document_chunks FOR SELECT TO chatbot_ro
    USING (EXISTS (SELECT 1 FROM public.documents d WHERE d.id = document_chunks.document_id));

DROP POLICY IF EXISTS chatbot_read ON public.embeddings;
CREATE POLICY chatbot_read ON public.embeddings FOR SELECT TO chatbot_ro
    USING (EXISTS (SELECT 1 FROM public.document_chunks c WHERE c.id = embeddings.chunk_id));

DROP POLICY IF EXISTS writer_all ON public.documents;
CREATE POLICY writer_all ON public.documents FOR ALL TO knowledge_writer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS writer_all ON public.document_chunks;
CREATE POLICY writer_all ON public.document_chunks FOR ALL TO knowledge_writer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS writer_all ON public.embeddings;
CREATE POLICY writer_all ON public.embeddings FOR ALL TO knowledge_writer USING (true) WITH CHECK (true);
