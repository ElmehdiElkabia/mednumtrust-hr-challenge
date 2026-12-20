# monitoring/

Observability (later milestones). The database already has a `monitoring`
schema, where `osiris_web` can read and write.

Rules for anything stored here:

- no raw PII, no SQL rows, no document text, no secrets
- store only routes, guardrail decisions, timings, token counts and costs
  (see `telemetry` in `contracts/schemas/internal/agents-chat-response.schema.json`)
- logs are redacted by default (`OSIRIS_LOG_REDACT=true`)
