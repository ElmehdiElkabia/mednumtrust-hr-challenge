-- Conversation log, feedback, preferences and validated terms.
-- The role chat_memory can write here and nowhere else. Every row belongs to one employee.

CREATE SCHEMA IF NOT EXISTS memory;
REVOKE ALL ON SCHEMA memory FROM PUBLIC;
GRANT USAGE ON SCHEMA memory, chatbot TO chat_memory;
-- Same reason as for chatbot_ro in 002: memory.py sets the identity with set_config.
GRANT EXECUTE ON FUNCTION pg_catalog.set_config(text, text, boolean) TO chat_memory;
DO $$
BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO chat_memory', current_database());
END
$$;

CREATE TABLE IF NOT EXISTS memory.messages (
    id          uuid PRIMARY KEY,
    session_id  text NOT NULL,
    employee_id integer NOT NULL,
    role        text NOT NULL,
    question    text NOT NULL,
    rewritten   text NOT NULL,
    route       text NOT NULL,
    answer      text NOT NULL,
    refused     boolean NOT NULL,
    sql_text    text,
    sources     jsonb NOT NULL DEFAULT '[]',
    latency_ms  integer NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS messages_session_idx ON memory.messages (employee_id, session_id, created_at);

CREATE TABLE IF NOT EXISTS memory.feedback (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    message_id  uuid NOT NULL REFERENCES memory.messages (id),
    employee_id integer NOT NULL,
    rating      integer NOT NULL CHECK (rating BETWEEN -1 AND 1),
    correction  text,
    status      text NOT NULL CHECK (status IN ('rating_only', 'learned', 'pending', 'rejected')),
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memory.preferences (
    employee_id integer PRIMARY KEY,
    language    text NOT NULL CHECK (language IN ('French', 'English')),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Company vocabulary taught by HR. Shared with everyone, so only HR may add to it.
CREATE TABLE IF NOT EXISTS memory.terms (
    term        text PRIMARY KEY,
    definition  text NOT NULL,
    employee_id integer NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE memory.messages    ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory.feedback    ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory.preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory.terms       ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA memory FROM PUBLIC, chat_memory;
GRANT SELECT, INSERT ON memory.messages, memory.feedback TO chat_memory;
GRANT SELECT, INSERT, UPDATE ON memory.preferences, memory.terms TO chat_memory;

DROP POLICY IF EXISTS own_rows ON memory.messages;
CREATE POLICY own_rows ON memory.messages TO chat_memory
    USING (employee_id = chatbot.current_employee_id()) WITH CHECK (employee_id = chatbot.current_employee_id());
DROP POLICY IF EXISTS own_rows ON memory.feedback;
CREATE POLICY own_rows ON memory.feedback TO chat_memory
    USING (employee_id = chatbot.current_employee_id()) WITH CHECK (employee_id = chatbot.current_employee_id());
DROP POLICY IF EXISTS own_rows ON memory.preferences;
CREATE POLICY own_rows ON memory.preferences TO chat_memory
    USING (employee_id = chatbot.current_employee_id()) WITH CHECK (employee_id = chatbot.current_employee_id());
DROP POLICY IF EXISTS read_terms ON memory.terms;
CREATE POLICY read_terms ON memory.terms FOR SELECT TO chat_memory USING (true);
DROP POLICY IF EXISTS hr_adds_terms ON memory.terms;
CREATE POLICY hr_adds_terms ON memory.terms FOR INSERT TO chat_memory
    WITH CHECK (chatbot.is_hr() AND employee_id = chatbot.current_employee_id());
DROP POLICY IF EXISTS hr_updates_terms ON memory.terms;
CREATE POLICY hr_updates_terms ON memory.terms FOR UPDATE TO chat_memory
    USING (chatbot.is_hr()) WITH CHECK (chatbot.is_hr() AND employee_id = chatbot.current_employee_id());
