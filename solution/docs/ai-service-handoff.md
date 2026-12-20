# Handoff for Developer 2 — integrating `apps/agents` (after milestone M1b)

The web gateway is ready. It already calls an AI service over HTTP; today that
service is the development stub. Your FastAPI service replaces it with
**no change in `apps/web`**: only configuration changes.

## What your service must expose (internal port 8001)

| Method and path | Request schema | Response schema | Notes |
|---|---|---|---|
| `POST /v1/chat` | `internal/agents-chat-request` | `internal/agents-chat-response` | HTTP 200 for every assistant decision (answer, refusal, clarification, abstention) |
| `POST /v1/feedback/learn` | `internal/feedback-process-request` | `internal/feedback-process-response` | synchronous; decide `learned`, `rejected` or `ignored` |
| `GET /health` | — | `internal/service-health` | liveness; **must report `"mode": "real"`** |
| `GET /ready` | — | `internal/service-health` | readiness (model reachable, DB reachable); 503 when not ready |

Schemas are in `solution/contracts/schemas/internal/`, with synthetic examples
in `solution/contracts/examples/`.

### Headers you receive

- `X-Internal-Token`: compare it with `OSIRIS_INTERNAL_API_TOKEN` in constant
  time. Answer 401 when it is wrong.
- `X-Request-Id`: a UUID. Put it in your logs and in `internal/error` bodies.

### Rules `apps/web` enforces on your answers

- The gateway discards additional metadata. When using FastAPI with
  `exclude_none=True`, you may omit null `sql`, `sql_result`,
  `rewritten_question` and feedback `reason`. Keep the chat envelope,
  including `telemetry` and `memory_updates`. Missing required fields,
  wrong types and invalid SQL results still produce **502**.
- For partial outages, use HTTP 200 with `"status": "degraded", "ready": true`
  only when the service can answer requests. Otherwise return 503 on
  `/ready`. See [AI availability](../contracts/README.md#ai-availability).
- `response.message_id` must equal the request's `message_id`. Otherwise **502**.
- `/health` must report the configured mode. `apps/web` runs with
  `OSIRIS_AI_MODE=real`, so a service that reports `mock` (or the stub) gets
  **503 `ai_mode_mismatch`**.
- The default chat budget is 50 s (`OSIRIS_AI_CHAT_TIMEOUT_MS`), including
  mode checks and retries. Chat timeouts return **504**. Health checks get
  2 s (`OSIRIS_AI_HEALTH_TIMEOUT_MS`). Feedback gets 20 s
  (`OSIRIS_AI_FEEDBACK_TIMEOUT_MS`). A learning timeout after storage
  returns **202** with `not_processed`.
- Errors: send `internal/error` with a non-2xx status. `apps/web` maps 5xx to
  503, 504 to 504, 401/403 and other 4xx to 502. **Never** encode an
  infrastructure failure as a refusal or an abstention, and never encode a
  refusal as an error.
- Chat is retried once only if the connection could not be made. Feedback
  learning is never retried, so make `/v1/feedback/learn` safe against
  duplicates by `feedback_id` anyway.
- The output gate runs after you: dangerous SQL or restricted values make
  `apps/web` replace your answer with a policy refusal. Treat that as a bug
  signal on your side; your own guardrails should catch it first.

### What you receive

- `user`: `{employee_id, role}`, already verified against the HRIS (an active
  or on-leave employee) and normalised (unknown roles become `employee`). Use it for
  `secure.set_identity()`. Never take identity from `message`.
- `history`: up to 20 earlier messages of this session, oldest first, already
  filtered to turns of the same or a lower role. The current question is not
  included. Assistant items carry `message_id`, `route`, `sql`, `refused` and
  `rewritten_question`.
- `preferences.answer_language` contains the saved language (`fr`, `en` or
  `null`) with any explicit current instruction applied for this turn.
  Return `memory_updates.preferences.answer_language` only for a lasting
  change. An explicit `null` clears it. Omit the field to keep it unchanged.
- Report the input language in `telemetry.detected_language` when available.
  Omit it or use `null` when unknown, even if the answer language is known.
- `reference_date`: always `2026-12-01`.

### What you return in `telemetry`

Report only real values. `llm` must be `null` when no model was called.
`apps/web` stores `route`, `guardrails`, `retrieval`, `sql`, `timings_ms` and
`llm` (provider, model, calls, tokens, cost) in `monitoring.interactions`.
Nothing is estimated on our side.

## Feedback learning

- `apps/web` stores the feedback first, then calls you **before** answering the
  jury. The harness waits only about 2 s before asking follow-up questions,
  so make learning fast, or at least make the knowledge available before you
  return `learned`.
- Return `learned` only if the correction was validated **and** stored.
  Otherwise return `rejected` (with a short `reason`) or `ignored`.
- A correction must never change access rules, business rules or database
  permissions.
- You get the original question, answer, route and SQL in `original`. The
  `correction` is already redacted (NIR, IBAN, phone, personal e-mail and
  secrets become `[REDACTED]`). Allow up to 8,000 Unicode code points in the
  internal request because redaction can expand a 4,000-code-point input.

## Database

- Keep separate `osiris_ai` and `osiris_reader` pools. Only the reader executes
  generated SQL. Follow the [transaction sequence](database.md#running-generated-sql-required-pattern-for-appsagents)
  to bind the verified caller to a single reader transaction.
- Statistics questions: use the interface listed for the user's role in
  `docs/database.md`, section "Statistics: which interface the AI agent must
  use". SQLSTATE 42501 `OSIRIS_RESTRICTED` and `suppressed = true` both mean
  "not available": say so, do not retry another way.
- You cannot read `app.*` (conversations, feedback) or `monitoring.*`. This is
  intentional; history and preferences arrive in the request.

## Current adapter: `solution/internal_api.py`

`internal_api.py` exposes the four endpoints above in front of the HR agent
(`solution/*.py`). It translates the contract without changing how the agent
answers: `agent.answer_turn` gives the official answer and the route it took.
`api.py` remains the agent's standalone service for local testing. Never
publish `api.py` on port 8000: Next.js already uses that port.

```bash
cd solution
.venv/bin/uvicorn internal_api:app --host 127.0.0.1 --port 8001
# Gateway on the host: OSIRIS_AI_SERVICE_URL=http://127.0.0.1:8001
```

- **Token:** the service refuses to start without `OSIRIS_INTERNAL_API_TOKEN`
  (16 characters or more, the same value as the gateway). It checks
  `X-Internal-Token` before the body.
- **Answers:** the agent uses the gateway's `message_id`, so feedback reaches
  the right answer. The agent's fallback sentence (route `error:*`, given when
  a model, database or tool fails) becomes a 503, never an answer.
- **Routes:** `database` → `sql`, `both` → `hybrid`, `clarify` →
  `clarification`, `greeting` and `preference` → `conversational`,
  `refused:*` → `refusal`. A `:no_evidence` route keeps its base route and
  adds an output flag.
- **Conversation memory:** stored once, by the gateway (`app.conversations`,
  `app.messages`, `app.user_preferences`). The agent reads the previous turn
  from `history` and the language from `preferences`
  (`internal_api.GatewayConversation`), and reports a new language request in
  `memory_updates.preferences`. It writes nothing to `memory.messages` or
  `memory.preferences` on this path (`api.py` still does, standalone).
- **Feedback:** stored once, by the gateway (`app.feedback`). The adapter only
  learns, through `memory.learn_correction`: an HR administrator's valid term
  definition is written to `memory.terms` and reported as `learned` with
  `knowledge_ids = ["memory.terms:<term>"]`. A wrong one is `rejected`.
  Everything else is `ignored` with a reason (rating only, or a correction from
  someone who is not an HR administrator).
- **Telemetry:** `llm.calls`, `prompt_tokens` and `completion_tokens` are the
  counts Ollama returned for this turn; `cost_usd` is `null` (a local model has
  no price). `timings_ms` has the measured steps plus `total`. Nothing is
  estimated.
- **Readiness:** `/ready` checks the agent database, the conversation memory
  and both Ollama models, and returns 503 while any of them fails.

`.venv/bin/python scripts/check_internal_api.py` checks every endpoint
against the JSON Schemas without a model or a database.

## Running the agent in Compose

`docker compose up --build` (in `solution/`) now starts the real engine:

| Service | Role |
|---|---|
| `ollama` | Model server (CPU). Models in the `ollama` volume. Only service with internet access (`model_download`), to fetch the models. |
| `models` | One-shot: `ollama pull` of `LLM_MODEL` and `EMBEDDING_MODEL` when they are not in the volume yet (about 2.5 GB on first start). |
| `agents-init` | One-shot, image `apps/agents/Dockerfile`: `scripts/setup_database.py --from-environment` (agent roles, views, memory and document tables in the shared database; never the HR tables) then `scripts/ingest_documents.py` (idempotent). Reads `../data` read-only. |
| `agents` | `uvicorn internal_api:app` on 8001, no published port, read-only filesystem, as `chatbot_ro`/`chat_memory`. |

- Web does not wait for the agent: until it is ready, `/api/ready` says so and
  `/chat` answers 503 `ai_unavailable`. Never a stub answer.
- Secrets: `OSIRIS_AGENT_DB_PASSWORD`, `OSIRIS_AGENT_MEMORY_DB_PASSWORD`,
  `OSIRIS_AGENT_WRITER_DB_PASSWORD`, `OSIRIS_INTERNAL_API_TOKEN` (see
  `.env.example`). The image holds no secret and does not read
  `solution/.env`.
- pgvector is in the schema `extensions`: `database/agent/001` and `002` find its schema and put it in the
  `search_path` of `chatbot_ro` and `knowledge_writer`. The standalone database keeps it in `public`.
- Ollama of the computer instead of the container: `-f compose.host-ollama.yml`.
- The shared database revokes `set_config` from PUBLIC; the agent's SQL
  (`database/agent/002`, `005`) grants it to `chatbot_ro` and `chat_memory`.
- `OBSIDIAN_ENABLED=false` in the container: learned terms live in
  `memory.terms`.
- Stub instead (development only): `-f compose.stub.yml`. Adminer and a host
  port for Ollama: `-f compose.dev-tools.yml` (127.0.0.1 only).

## How to test your service against the gateway

```bash
bash solution/scripts/test-contracts.sh         # your payloads vs the schemas
cd solution && docker compose up -d --build      # with your agents service enabled
curl -s localhost:8000/api/ready                 # expect {"status":"ready","ai_mode":"real",...}
curl -s localhost:8000/chat -H 'content-type: application/json' \
  -d '{"session_id":"t1","user":{"employee_id":35,"role":"employee"},"message":"Combien de jours de télétravail par semaine ?"}'
python3 eval/evaluate.py --questions eval/questions_dev.jsonl --config eval/eval_config.json \
  --db data/hris/mednumtrust_hr.db --endpoint http://localhost:8000 --team osiris --out results   # run from the repo root
```

The gateway suite (`bash solution/scripts/test-web.sh`) keeps using the stub.
Run it after changes to the contracts.

## Questions to agree on together

- The model provider for the jury (hosted API or Ollama) and its egress network.
- Which additional retrieval and SQL metrics should be persisted. Only fields
  declared in the schema are retained.
- Whether `/ready` should fail when the model provider is unreachable (we
  recommend yes).
