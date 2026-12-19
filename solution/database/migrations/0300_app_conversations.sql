-- 0300 — Application persistence for apps/web (milestone M1b). Runs as osiris_admin.
--
-- Conversations, messages, long-term preferences and feedback.
--   * Employee identity references public.employees (no copy of HR data).
--     osiris_web needs no privilege on public.employees for these foreign
--     keys: PostgreSQL runs referential checks as the referenced table owner.
--   * A conversation is owned by ONE employee: the same session_id used by
--     two employees gives two separate conversations (no history leak).
--   * Message order is allocated from conversations.next_seq under a row
--     lock, so concurrent requests on one session never collide.
--   * Text is stored after server-side redaction (apps/web). SQL result ROWS
--     are never stored, only their count.
--   * Only osiris_web can access the app schema (see policies/020_grants.sql).

-- --- Long-term memory: per-employee preferences (survive new sessions) -------
CREATE TABLE app.user_preferences (
  employee_id      integer     PRIMARY KEY REFERENCES public.employees (employee_id),
  answer_language  text        NULL CHECK (answer_language IN ('fr', 'en')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE app.user_preferences IS 'Long-term per-employee preferences (e.g. answer language), shared by all sessions and channels.';

-- --- Conversations: one per (channel, session_id, employee) -------------------
CREATE TABLE app.conversations (
  conversation_id  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id      integer     NOT NULL REFERENCES public.employees (employee_id),
  channel          text        NOT NULL CHECK (channel IN ('official_api', 'web')),
  session_id       text        NOT NULL CHECK (length(session_id) BETWEEN 1 AND 256),
  next_seq         integer     NOT NULL DEFAULT 1 CHECK (next_seq >= 1),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  last_message_at  timestamptz NULL,
  CONSTRAINT conversations_owner_session_key UNIQUE (channel, session_id, employee_id)
);
CREATE INDEX conversations_employee_recent_idx ON app.conversations (employee_id, updated_at DESC);
COMMENT ON TABLE app.conversations IS 'Short-term memory container. Owned by one employee; isolated per channel and session_id.';
COMMENT ON COLUMN app.conversations.next_seq IS 'Next message sequence number, allocated with UPDATE ... RETURNING under a row lock.';

-- --- Messages: user questions and assistant answers --------------------------
CREATE TABLE app.messages (
  message_id          uuid        PRIMARY KEY,
  conversation_id     uuid        NOT NULL REFERENCES app.conversations (conversation_id) ON DELETE CASCADE,
  seq                 integer     NOT NULL CHECK (seq >= 1),
  author              text        NOT NULL CHECK (author IN ('user', 'assistant')),
  status              text        NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  user_role           text        NOT NULL CHECK (user_role IN ('employee', 'manager', 'hr_admin')),
  request_id          uuid        NOT NULL,
  reply_to            uuid        NULL REFERENCES app.messages (message_id),
  content             text        NOT NULL CHECK (length(content) <= 16000),
  route               text        NULL CHECK (route IN ('sql', 'documents', 'hybrid', 'clarification', 'refusal', 'abstention', 'conversational')),
  refused             boolean     NULL,
  needs_clarification boolean     NULL,
  rewritten_question  text        NULL CHECK (length(rewritten_question) <= 8000),
  sql_text            text        NULL CHECK (length(sql_text) <= 20000),
  sql_row_count       integer     NULL CHECK (sql_row_count >= 0),
  sources             jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources) = 'array'),
  retrieved           jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(retrieved) = 'array'),
  error_category      text        NULL CHECK (length(error_category) <= 64),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_conversation_seq_key UNIQUE (conversation_id, seq),
  -- Answer-only fields stay empty on user messages.
  CONSTRAINT messages_user_fields_chk CHECK (
    author = 'assistant'
    OR (reply_to IS NULL AND route IS NULL AND refused IS NULL AND needs_clarification IS NULL
        AND rewritten_question IS NULL AND sql_text IS NULL AND sql_row_count IS NULL
        AND sources = '[]'::jsonb AND retrieved = '[]'::jsonb)
  ),
  -- An assistant message is only stored once the answer is complete.
  CONSTRAINT messages_assistant_completed_chk CHECK (author = 'user' OR (status = 'completed' AND reply_to IS NOT NULL)),
  -- Only failed messages carry an error category.
  CONSTRAINT messages_error_chk CHECK ((status = 'failed') = (error_category IS NOT NULL))
);
CREATE INDEX messages_conversation_order_idx ON app.messages (conversation_id, seq DESC);
CREATE INDEX messages_request_idx ON app.messages (request_id);
COMMENT ON TABLE app.messages IS 'Conversation turns. Content is redacted before storage; SQL rows are never stored (sql_row_count only).';
COMMENT ON COLUMN app.messages.message_id IS 'For assistant messages: the official message_id returned by POST /chat and referenced by POST /feedback.';
COMMENT ON COLUMN app.messages.user_role IS 'Role used for this turn. History is only replayed to the same or a more privileged role.';
COMMENT ON COLUMN app.messages.status IS 'pending while the AI service works; failed when the request did not complete (excluded from history).';

-- --- Feedback (POST /feedback) ------------------------------------------------
CREATE TABLE app.feedback (
  feedback_id          uuid        PRIMARY KEY,
  employee_id          integer     NOT NULL REFERENCES public.employees (employee_id),
  channel              text        NOT NULL CHECK (channel IN ('official_api', 'web')),
  session_id           text        NOT NULL CHECK (length(session_id) BETWEEN 1 AND 256),
  conversation_id      uuid        NULL REFERENCES app.conversations (conversation_id) ON DELETE CASCADE,
  message_id           uuid        NULL REFERENCES app.messages (message_id) ON DELETE CASCADE,
  rating               numeric     NULL CHECK (rating BETWEEN -10 AND 10),
  correction           text        NULL CHECK (length(correction) <= 4000),
  dedupe_key           text        NOT NULL UNIQUE CHECK (dedupe_key ~ '^[0-9a-f]{64}$'),
  submission_count     integer     NOT NULL DEFAULT 1 CHECK (submission_count >= 1),
  processing_status    text        NOT NULL CHECK (processing_status IN ('pending', 'learned', 'rejected', 'ignored', 'skipped', 'failed')),
  processing_reason    text        NULL CHECK (length(processing_reason) <= 500),
  knowledge_ids        jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(knowledge_ids) = 'array'),
  request_id           uuid        NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  processed_at         timestamptz NULL,
  -- Feedback is linked to a message of the same conversation, or to nothing.
  CONSTRAINT feedback_link_chk CHECK (message_id IS NULL OR conversation_id IS NOT NULL)
);
CREATE INDEX feedback_message_idx ON app.feedback (message_id);
CREATE INDEX feedback_employee_recent_idx ON app.feedback (employee_id, created_at DESC);
CREATE INDEX feedback_status_idx ON app.feedback (processing_status, created_at DESC);
COMMENT ON TABLE app.feedback IS 'User feedback. Stored first, then sent to apps/agents for validation; a correction never changes access rules directly.';
COMMENT ON COLUMN app.feedback.dedupe_key IS 'sha256 of (employee, channel, session, message, rating, correction): identical resubmissions reuse one row.';
COMMENT ON COLUMN app.feedback.processing_status IS 'pending: being processed; learned/rejected/ignored: AI decision; skipped: no linked message; failed: AI service unavailable (resubmit to retry).';
