-- 0310 — Sanitized interaction telemetry for the future AI Operations dashboard
-- (milestone M1b). Runs as osiris_admin.
--
-- One row per /chat or /feedback request handled by apps/web.
--   * No free text from users or documents: question, answer, rewritten
--     question and SQL live in app.messages (access-controlled), never here.
--   * Metrics come only from what was measured (apps/web timings) or reported
--     by the AI service (telemetry contract). Nothing is estimated.
--   * ai_mode separates development-stub traffic ('mock') from the real AI
--     service ('real'); dashboards and benchmarks must filter on it.
--   * Append-only for osiris_web (SELECT, INSERT).

CREATE TABLE monitoring.interactions (
  interaction_id       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id           uuid        NOT NULL,
  kind                 text        NOT NULL CHECK (kind IN ('chat', 'feedback')),
  channel              text        NOT NULL CHECK (channel IN ('official_api', 'web')),
  occurred_at          timestamptz NOT NULL DEFAULT now(),
  user_role            text        NULL CHECK (user_role IN ('employee', 'manager', 'hr_admin')),
  conversation_id      uuid        NULL,
  message_id           uuid        NULL,
  feedback_id          uuid        NULL,
  http_status          smallint    NOT NULL CHECK (http_status BETWEEN 100 AND 599),
  outcome              text        NOT NULL CHECK (outcome IN (
                         'answered', 'refused', 'clarification', 'abstention',
                         'feedback_learned', 'feedback_rejected', 'feedback_ignored',
                         'feedback_skipped', 'feedback_not_processed', 'feedback_pending',
                         'client_error', 'error')),
  route                text        NULL CHECK (route IN ('sql', 'documents', 'hybrid', 'clarification', 'refusal', 'abstention', 'conversational')),
  refused              boolean     NULL,
  needs_clarification  boolean     NULL,
  error_category       text        NULL CHECK (length(error_category) <= 64),
  latency_ms           integer     NOT NULL CHECK (latency_ms >= 0),
  ai_latency_ms        integer     NULL CHECK (ai_latency_ms >= 0),
  ai_mode              text        NULL CHECK (ai_mode IN ('real', 'mock')),
  model_provider       text        NULL CHECK (length(model_provider) <= 100),
  model_name           text        NULL CHECK (length(model_name) <= 200),
  llm_calls            integer     NULL CHECK (llm_calls >= 0),
  prompt_tokens        integer     NULL CHECK (prompt_tokens >= 0),
  completion_tokens    integer     NULL CHECK (completion_tokens >= 0),
  cost_usd             numeric     NULL CHECK (cost_usd >= 0),
  sql_row_count        integer     NULL CHECK (sql_row_count >= 0),
  sources_count        integer     NULL CHECK (sources_count >= 0),
  retrieved_count      integer     NULL CHECK (retrieved_count >= 0),
  retrieval            jsonb       NULL CHECK (retrieval IS NULL OR jsonb_typeof(retrieval) = 'object'),
  sql_meta             jsonb       NULL CHECK (sql_meta IS NULL OR jsonb_typeof(sql_meta) = 'object'),
  guardrails           jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(guardrails) = 'array'),
  output_policy        jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(output_policy) = 'array'),
  timings              jsonb       NULL CHECK (timings IS NULL OR jsonb_typeof(timings) = 'object')
);
CREATE INDEX interactions_recent_idx ON monitoring.interactions (occurred_at DESC);
CREATE INDEX interactions_kind_recent_idx ON monitoring.interactions (kind, ai_mode, occurred_at DESC);
CREATE INDEX interactions_message_idx ON monitoring.interactions (message_id);
CREATE INDEX interactions_request_idx ON monitoring.interactions (request_id);
COMMENT ON TABLE monitoring.interactions IS 'Sanitized per-request telemetry (no user text, no SQL rows, no secrets). ai_mode=mock rows come from the development stub and are not AI measurements.';
COMMENT ON COLUMN monitoring.interactions.output_policy IS 'Decisions of the apps/web output gate (rule names only).';
COMMENT ON COLUMN monitoring.interactions.guardrails IS 'Guardrail decisions reported by the AI service (layer, decision, rule; details redacted).';
