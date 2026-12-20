#!/usr/bin/env bash
# M1b application schema: privileges, isolation constraints and integrity.
# Runs inside the test container like the other suites; leaves no data behind
# (every write happens in a transaction that is rolled back).
set -uo pipefail
source "$(dirname "$0")/lib.sh"

EMP="${OSIRIS_TEST_EMPLOYEE_ID:?}"
HR="${OSIRIS_TEST_HR_ADMIN_ID:?}"
APP_TABLES="app.user_preferences app.conversations app.messages app.feedback app.web_sessions"

section "Tables exist and are owned by osiris_admin"
expect_eq "5 app tables + monitoring.interactions" 6 \
  "$(super_val "SELECT count(*) FROM pg_tables WHERE (schemaname = 'app' AND tablename IN ('user_preferences','conversations','messages','feedback','web_sessions')) OR (schemaname = 'monitoring' AND tablename = 'interactions')")"
expect_eq "all owned by osiris_admin" 0 \
  "$(super_val "SELECT count(*) FROM pg_tables WHERE schemaname IN ('app','monitoring') AND tableowner <> 'osiris_admin'")"

section "osiris_web: minimum privileges"
for t in $APP_TABLES; do
  expect_eq "$t: SELECT/INSERT/UPDATE yes, DELETE/TRUNCATE no" "t|t|t|f|f" \
    "$(super_val "SELECT has_table_privilege('osiris_web','$t','SELECT') || '|' || has_table_privilege('osiris_web','$t','INSERT') || '|' || has_table_privilege('osiris_web','$t','UPDATE') || '|' || has_table_privilege('osiris_web','$t','DELETE') || '|' || has_table_privilege('osiris_web','$t','TRUNCATE')" | sed 's/true/t/g; s/false/f/g')"
done
expect_eq "monitoring.interactions: append-only (SELECT/INSERT yes, UPDATE/DELETE no)" "t|t|f|f" \
  "$(super_val "SELECT has_table_privilege('osiris_web','monitoring.interactions','SELECT') || '|' || has_table_privilege('osiris_web','monitoring.interactions','INSERT') || '|' || has_table_privilege('osiris_web','monitoring.interactions','UPDATE') || '|' || has_table_privilege('osiris_web','monitoring.interactions','DELETE')" | sed 's/true/t/g; s/false/f/g')"
out="$(sql_as osiris_web <<<"BEGIN; DELETE FROM app.messages; ROLLBACK;")"; st=$?
expect_error "osiris_web cannot DELETE messages" "$out" "$st"
out="$(sql_as osiris_web <<<"BEGIN; UPDATE monitoring.interactions SET latency_ms = 0; ROLLBACK;")"; st=$?
expect_error "osiris_web cannot rewrite telemetry" "$out" "$st"

section "Other roles cannot see private conversations"
for role in osiris_ai osiris_reader osiris_ingestion; do
  expect_eq "$role: no privilege on app.* or monitoring.*" 0 \
    "$(super_val "SELECT count(*) FROM pg_tables WHERE schemaname IN ('app','monitoring') AND (has_table_privilege('$role', schemaname || '.' || tablename, 'SELECT') OR has_table_privilege('$role', schemaname || '.' || tablename, 'INSERT'))")"
  expect_eq "$role: no USAGE on schemas app, monitoring" "f|f" \
    "$(super_val "SELECT has_schema_privilege('$role','app','USAGE') || '|' || has_schema_privilege('$role','monitoring','USAGE')" | sed 's/true/t/g; s/false/f/g')"
done
out="$(as_reader "$HR" hr_admin "SELECT count(*) FROM app.messages;")"; st=$?
expect_error "generated SQL (hr_admin identity) cannot read app.messages" "$out" "$st"
out="$(as_reader "$HR" hr_admin "SELECT count(*) FROM app.feedback;")"; st=$?
expect_error "generated SQL cannot read app.feedback" "$out" "$st"
out="$(as_reader "$HR" hr_admin "SELECT count(*) FROM monitoring.interactions;")"; st=$?
expect_error "generated SQL cannot read monitoring" "$out" "$st"
out="$(as_reader "$HR" hr_admin "SELECT count(*) FROM app.web_sessions;")"; st=$?
expect_error "generated SQL cannot read browser sessions" "$out" "$st"

section "Integrity and isolation constraints (osiris_web, rolled back)"
expect_eq "FK to public.employees works without privileges on public" 1 "$(sql_as osiris_web <<SQL
BEGIN;
INSERT INTO app.conversations (employee_id, channel, session_id) VALUES ($EMP, 'official_api', 'db-test-session') RETURNING 1;
ROLLBACK;
SQL
)"
out="$(sql_as osiris_web <<<"BEGIN; INSERT INTO app.conversations (employee_id, channel, session_id) VALUES (999999999, 'official_api', 's'); ROLLBACK;")"; st=$?
expect_error "unknown employee rejected by foreign key" "$out" "$st" "violates foreign key"
expect_eq "same session_id, two employees -> two conversations" 2 "$(sql_as osiris_web <<SQL
BEGIN;
INSERT INTO app.conversations (employee_id, channel, session_id) VALUES ($EMP, 'official_api', 'shared-session') \g /dev/null
INSERT INTO app.conversations (employee_id, channel, session_id) VALUES ($HR, 'official_api', 'shared-session') \g /dev/null
SELECT count(*) FROM app.conversations WHERE session_id = 'shared-session';
ROLLBACK;
SQL
)"
out="$(sql_as osiris_web <<SQL
BEGIN;
INSERT INTO app.conversations (employee_id, channel, session_id) VALUES ($EMP, 'official_api', 'dup') \g /dev/null
INSERT INTO app.conversations (employee_id, channel, session_id) VALUES ($EMP, 'official_api', 'dup');
ROLLBACK;
SQL
)"; st=$?
expect_error "one conversation per (channel, session, employee)" "$out" "$st" "conversations_owner_session_key"
out="$(sql_as osiris_web <<SQL
BEGIN;
WITH c AS (INSERT INTO app.conversations (employee_id, channel, session_id) VALUES ($EMP, 'official_api', 'seq') RETURNING conversation_id)
INSERT INTO app.messages (message_id, conversation_id, seq, author, status, user_role, request_id, content)
SELECT gen_random_uuid(), conversation_id, s, 'user', 'completed', 'employee', gen_random_uuid(), 'q' FROM c, (VALUES (1), (1)) v(s);
ROLLBACK;
SQL
)"; st=$?
expect_error "message order is unique per conversation" "$out" "$st" "messages_conversation_seq_key"
out="$(sql_as osiris_web <<SQL
BEGIN;
WITH c AS (INSERT INTO app.conversations (employee_id, channel, session_id) VALUES ($EMP, 'official_api', 'chk') RETURNING conversation_id)
INSERT INTO app.messages (message_id, conversation_id, seq, author, status, user_role, request_id, content, sql_text)
SELECT gen_random_uuid(), conversation_id, 1, 'user', 'completed', 'employee', gen_random_uuid(), 'q', 'SELECT 1' FROM c;
ROLLBACK;
SQL
)"; st=$?
expect_error "user messages cannot carry answer fields" "$out" "$st" "messages_user_fields_chk"
out="$(sql_as osiris_web <<<"BEGIN READ ONLY; INSERT INTO app.user_preferences (employee_id, answer_language) VALUES ($EMP, 'en'); ROLLBACK;")"; st=$?
expect_error "read-only transaction blocks a write the role is allowed to do" "$out" "$st" "read-only transaction"
out="$(sql_as osiris_web <<<"BEGIN; INSERT INTO app.user_preferences (employee_id, answer_language) VALUES ($EMP, 'de'); ROLLBACK;")"; st=$?
expect_error "only fr/en language preferences" "$out" "$st" "check constraint"

out="$(sql_as osiris_web <<<"BEGIN; INSERT INTO app.web_sessions (token_hash, employee_id, user_role, persona, expires_at) VALUES ('\\x00', $EMP, 'employee', 'employee', now() + interval '1 hour'); ROLLBACK;")"; st=$?
expect_error "session stores a 32-byte token hash, not a token" "$out" "$st" "check constraint"
out="$(sql_as osiris_web <<<"BEGIN; INSERT INTO app.web_sessions (token_hash, employee_id, user_role, persona, expires_at) VALUES (sha256('t'::bytea), $EMP, 'employee', 'employee', now() - interval '1 hour'); ROLLBACK;")"; st=$?
expect_error "session must expire after it is created" "$out" "$st" "web_sessions_expiry_chk"
out="$(sql_as osiris_web <<<"BEGIN; INSERT INTO app.web_sessions (token_hash, employee_id, user_role, persona, expires_at) VALUES (sha256('t'::bytea), $EMP, 'admin', 'employee', now() + interval '1 hour'); ROLLBACK;")"; st=$?
expect_error "session role limited to the three business roles" "$out" "$st" "check constraint"
expect_eq "osiris_web can revoke a session (UPDATE), rolled back" 1 "$(sql_as osiris_web <<SQL
BEGIN;
INSERT INTO app.web_sessions (token_hash, employee_id, user_role, persona, expires_at)
VALUES (sha256('t'::bytea), $EMP, 'employee', 'employee', now() + interval '1 hour') \g /dev/null
UPDATE app.web_sessions SET revoked_at = now() WHERE token_hash = sha256('t'::bytea) RETURNING 1;
ROLLBACK;
SQL
)"
out="$(sql_as osiris_web <<<"BEGIN; DELETE FROM app.web_sessions; ROLLBACK;")"; st=$?
expect_error "osiris_web cannot DELETE sessions (revocation only)" "$out" "$st"

summary "app schema"
