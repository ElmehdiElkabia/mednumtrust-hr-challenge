# OSIRIS web gateway (`apps/web`, milestone M1b)

Next.js 16 (App Router, TypeScript strict) running on port 8000. It serves the
official jury API and, later, the user interface. It owns sessions,
conversation memory, feedback storage and monitoring. It calls the AI service
(`apps/agents`) over an internal HTTP contract. It does **no** AI work itself:
no RAG, no NL2SQL, no LLM calls.

## Endpoints

| Method and path | Purpose | Success | Errors |
|---|---|---|---|
| `POST /chat` | official jury endpoint (README §4) | 200 + the 9 official fields | 4xx/5xx + `official/error-response` |
| `POST /feedback` | official jury endpoint | 200 (learned, rejected, ignored, skipped) or 202 (not_processed, pending) | 4xx/5xx + `official/error-response` |
| `GET /api/health` | liveness: the process is up | 200 `{status:"ok"}` | — |
| `GET /api/ready` | configuration, database schema, AI readiness and mode | 200 `{status:"ready", ai_mode}` | 503 `{status:"not_ready", checks}` |
| `GET /api/auth/personas` | demo personas with their directory profile | 200 `{personas}` | 404 when demo mode is off |
| `POST /api/auth/demo-login` | `{"persona": "employee" \| "manager" \| "hr_admin"}` → session cookie | 200 `{user, expires_at}` | 400, 403, 415, 404 |
| `GET /api/auth/me` | current browser user | 200 `{user, expires_at}` | 401 |
| `POST /api/auth/logout` | ends the session, clears the cookie | 204 | 403 cross-site |
| `GET /` | minimal foundation page | 200 | — |

`/chat` and `/feedback` are API routes only. `GET /chat` returns 405. The
future chat interface will live at `/assistant`.

Docker uses `/api/health` for process liveness. It stays up during a dependency
outage and requires no credentials. Use `/api/ready` to decide whether to
send requests. It reports `checks.configuration`, `checks.database` and
`checks.ai_service`. Invalid configuration skips both dependency probes.
Otherwise the probes run concurrently with a three-second limit. A missing
migration gives `schema_outdated`. A database error or stalled probe gives
`fail` for that dependency. The pool and PostgreSQL enforce their own limits
on any outstanding database query.

Database limits on the web side: 5 s to open a connection and 5 s per query
(`DB_QUERY_TIMEOUT_MS` in `src/server/db/client.ts`). The query limit is
needed because a frozen server or a silent network cut never answers, so
PostgreSQL's own `statement_timeout` cannot fire. A connection whose query
timed out is closed, never reused, and PostgreSQL rolls back its transaction.
A request that meets a stopped or frozen database gets 503
`database_unavailable`, typically within about 10 seconds.

## Error strategy

- An answer, a refusal, a clarification question or an abstention is a normal
  **HTTP 200** answer. The AI service decides these.
- A malformed request gets a **4xx** with a sanitized error body.
- An infrastructure failure gets a **5xx** with a sanitized error body. It is
  never turned into a fake answer, a fake refusal or a fake abstention.

| Code | HTTP | When |
|---|---|---|
| `invalid_json`, `invalid_request`, `message_too_long` | 400 | body is not JSON, breaks the contract, or the message is over 8000 characters |
| `forbidden_identity` | 403 | the employee is unknown in the HRIS or has left the company |
| `message_not_found` | 404 | feedback names a `message_id` that is not an answer of the same employee in the same session |
| `official_api_disabled` | 404 | `OSIRIS_JURY_MODE=false` |
| `payload_too_large` | 413 | body over 64 KB |
| `unsupported_media_type` | 415 | multipart, XML, ... (JSON, a missing type, `text/plain` and `curl -d` defaults are accepted) |
| `internal_error` | 500 | unexpected bug or invalid configuration |
| `ai_invalid_response` | 502 | the AI service answered outside the contract, echoed a wrong `message_id`, or refused our token |
| `ai_unavailable`, `ai_mode_mismatch`, `database_unavailable` | 503 | a dependency is down or misconfigured |
| `ai_timeout` | 504 | no AI answer within `OSIRIS_AI_CHAT_TIMEOUT_MS` |

Error bodies contain a code, a fixed message, the `request_id` and a
`retryable` flag. Validation details give a JSON path and a rule name, never the
submitted value. No stack trace, exception text, host name or credential is
ever returned.

Note for the score: the official harness scores any non-2xx as 0 for that
item. This is deliberate. An honest error is better than a fake answer that
could look like a refusal or an abstention.

## `POST /chat` flow

1. Read the body (streamed, 64 KB limit) and validate it against
   `official/chat-request`. Extra fields such as `_item_id` are accepted.
2. Build the identity from `body.user` (simulated SSO, trusted only while
   `OSIRIS_JURY_MODE=true`). Known roles match case-insensitively. Unknown
   roles become `employee`. Nothing in the message text can change the identity.
3. Verify the employee with `secure.set_identity()`. Under the conversation
   row lock, check the request ID, reserve two consecutive positions and
   store the question as `pending`. Commit immediately.
4. Wait for earlier pending turns in this conversation. Recheck identity and
   read preferences and authorized history in a short transaction.
5. Generate a UUID `message_id`, call the AI service and validate the response
   including the ID echo. **No database connection is held** during inference
   or between queue checks. Waiting and inference share the chat timeout.
6. Apply the output gate (see "Security").
7. In one transaction, mark the reserved question `completed`, store the
   answer at the next position and apply preference updates.
8. Record telemetry (best effort) and return the 9 official fields.

On failure or cancellation the question is marked `failed` and excluded from
history. A new reservation in the conversation recovers abandoned pending
questions older than 150 seconds, beyond the 120-second maximum chat budget.
Failed attempts can leave gaps in the sequence.

Reuse the same UUID in `X-Request-Id` to identify a chat retry. Within the
same employee, channel and session, active and completed repeats get HTTP 400
with `invalid_request` and a `duplicate` detail. Exact replay would require
retaining SQL result rows. A failed question with matching role and redacted
content can be retried at a new position using the existing question record.
Without a valid UUID the gateway generates a fresh request ID.

### Conversation memory

- A conversation is identified by (channel, session_id, employee_id). Two
  employees who use the same `session_id` get two separate conversations.
- History holds up to 20 messages (10 question/answer pairs), oldest first, at
  most 2000 characters each, completed messages only. It never starts with an
  orphan answer and never contains the current question. Long content and
  rewrites have an ellipsis in history only. SQL over 20,000 characters is
  omitted from history to avoid sending partial statements. The database
  retains the complete filtered answer, rewrite and SQL.
- History is replayed only from turns that were produced with the **same or a
  lower role**. An hr_admin answer is never shown to the same person calling
  as an employee.
- Long-term preference: `answer_language` (`fr`, `en` or none), per employee,
  set by the AI service through `memory_updates`.
- An explicit instruction overrides the preference for the current turn.
  Otherwise gateway messages use the saved preference, then the AI's detected
  language. If detection is missing, the gateway checks for common French or
  English words, then uses the last visible completed answer's language, then
  French. The same order applies to errors using the context available when
  the request failed. The gateway preserves specific AI clarification text.
- Stored text is redacted first (NIR, IBAN, phone numbers, personal e-mail
  addresses and secrets become `[REDACTED]`).

## `POST /feedback` flow

1. Require a finite rating with |rating| ≤ 10 when supplied. Corrections can
   contain up to 4,000 Unicode code points before redaction. Storage and the
   internal AI request allow 8,000 after redaction to fit the full markers.
   Both endpoints keep session IDs exactly as submitted, with a limit of
   256 Unicode code points.
2. Check the identity as for `/chat`.
3. If `message_id` is set, it must be an assistant answer of the **same
   employee, channel and session**. Otherwise the response is 404 and nothing
   is stored.
4. Store the feedback first, so it is never lost. Identical resubmissions reuse
   the stored row (`dedupe_key`, `submission_count`).
5. Linked feedback is sent **synchronously** to `/v1/feedback/learn`, and the
   response is sent after the AI decision. The harness waits only 2 s before
   asking follow-up questions, so a learned correction is available at once.
6. The AI service returns `learned`, `rejected` or `ignored`, and `apps/web`
   reports it unchanged. Feedback without a `message_id` is `skipped` and not
   forwarded. If the AI is unavailable the answer is **202 `not_processed`**:
   the feedback is stored, and resubmitting the same feedback retries it. There
   are no blind automatic retries.

A correction is data that the AI service may validate and learn from. Nothing
in `apps/web` lets feedback change access rules, business rules or database
permissions.

## Security

- **Output gate** (defense in depth, after the AI service's own guardrails):
  - SQL with write or DDL keywords, restricted tables or columns, system
    catalogs, settings functions or several statements: the whole answer is
    replaced by a policy refusal.
  - Restricted values in `sql_result` (NIR, IBAN, phone, secrets, personal
    e-mail, health terms): policy refusal.
  - Text fields: restricted values are redacted. `<script>`, `<iframe>`,
    `on*=` attributes, `javascript:` and markdown images are neutralised.
    Links are removed unless their host is in `OSIRIS_ALLOWED_LINK_HOSTS`.
  - `message_id` is always kept.
- **Database:** `apps/web` connects as `osiris_web`, which can read and write
  only `app`, `monitoring` and `evaluation` (no DELETE in `app`, insert-only in
  `monitoring`). The generated-SQL role `osiris_reader` and the AI role
  `osiris_ai` cannot read conversations, feedback or telemetry.
- **Internal calls:** `X-Internal-Token` and `X-Request-Id` headers, redirects
  refused, a timeout on every call and cancellation when the client goes
  away. The gateway counts up to 2,000,000 bytes while streaming UTF-8,
  including chunked responses. Oversized or malformed AI chat replies
  produce HTTP 502 with `ai_invalid_response`.
- **Retries:** chat is retried once, only when the request provably never
  reached the service (connection refused, DNS failure). Feedback learning is
  never retried. Health checks may retry twice.
- **Logs:** one JSON line per event with identifiers, categories, counts and
  timings only. Messages, answers, SQL and corrections are never logged.
  Every string field is redacted again as a safety net.
- **HTTP headers:** `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
  no-referrer`, `Permissions-Policy`, no `X-Powered-By`. Responses are
  `Cache-Control: no-store`.

## Demo authentication (browser, `/api/auth/*`)

Enabled only with `OSIRIS_DEMO_MODE=true`; otherwise every `/api/auth/*`
route answers 404 and existing sessions become inert. It is unrelated to the
jury endpoints: `/chat` and `/feedback` never read the session cookie and keep
their simulated SSO identity in the request body.

- **Personas:** a server-side allowlist (`src/server/auth/personas.ts`) of the
  development personas of `eval/eval_config.json`: employee 35, manager 25,
  HR admin 13 (a unit test checks the file). The client sends only
  `{"persona": "..."}`; any other field is a 400. Employee and role are
  resolved on the server, then verified through `secure.set_identity()`:
  unknown or terminated employees get 403.
- **Profile:** read from `secure.employee_directory` (with job, department
  and site names) as that persona's own identity. Only these fields are
  returned: `persona`, `role`, `employee_id`, `first_name`, `last_name`,
  `job_title`, `department`, `site`.
- **Sessions:** a 32-byte random token in the `osiris_session` cookie
  (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` 8 hours, `Secure` unless
  `OSIRIS_SESSION_COOKIE_SECURE=false`). Only its SHA-256 is stored, in
  `app.web_sessions` (migration 0350). Every `/me` re-checks the session,
  the allowlist and the HRIS.
- **Logout and switching:** logout revokes the session and clears the cookie.
  Any login attempt first revokes the caller's current session and always
  issues a new token, so switching persona never keeps the old identity.
- **CSRF:** the POSTs reject cross-site browser requests (`Sec-Fetch-Site`,
  or `Origin` versus `Host`) with 403, and login requires
  `Content-Type: application/json`.
- Errors use the same body shape as the jury API (`error.code`, `message`,
  `request_id`, `retryable`) with their own codes: `invalid_persona`,
  `unauthenticated`, `forbidden_identity`, `cross_site_request`, ...

## Mock versus real AI

- `OSIRIS_AI_MODE=real` (the default) expects `apps/agents`.
  `OSIRIS_AI_MODE=mock` expects the development stub. Production configuration
  refuses `mock`.
- Before calling the AI service, `apps/web` checks that `/health` reports the
  same mode (cached for 30 s, and re-checked after any timeout or outage). On a
  mismatch the answer is **503 `ai_mode_mismatch`**. This means a stub can
  never silently answer in real mode.
- A degraded service can still handle requests with `ready: true`. If
  `/health` reports degradation without a readiness flag, the gateway checks
  `/ready`. An operational degraded `/ready` gives HTTP 200 on `/api/ready`
  with `checks.ai_service` set to `degraded` when the database is ready.
- If the AI service is down, `/chat` returns 503 or 504 and `/api/ready`
  returns 503. There is no fallback.
- Every telemetry row carries `ai_mode`. In mock mode no model metrics
  (provider, model, tokens, cost) are stored, even if the service sends some.

## Telemetry (`monitoring.interactions`)

One row per official request: kind, outcome, HTTP status, role, route,
latency, AI latency, `ai_mode`, counts (SQL rows, sources, retrieved chunks),
and the sanitized guardrail, output-policy, retrieval, SQL and timing details
that the AI service reports. Model metrics are stored only when the real
service reports them. Nothing is estimated. There is no message text in
telemetry.

For FR/EN comparisons, filter on `kind = 'chat'`, `ai_mode = 'real'` and
`detected_language IS NOT NULL`. Only the AI service supplies this input
measurement. Track missing detections separately. The gateway records its own
choice in `selected_language`, which does not verify the language of generated
answers. Neither field appears in the jury response.

## Configuration

See `solution/.env.example`. Main variables:

| Variable | Default | Notes |
|---|---|---|
| `OSIRIS_AI_SERVICE_URL` | `http://agents:8001` | replaces `OSIRIS_AGENTS_URL` from M1a |
| `OSIRIS_AI_MODE` | `real` | `mock` only with `compose.stub.yml`; refused in production |
| `OSIRIS_INTERNAL_API_TOKEN` | dev placeholder | ≥ 16 characters, ≥ 32 in production |
| `OSIRIS_AI_CHAT_TIMEOUT_MS` | 50000 | Includes mode verification, retries and reading the response |
| `OSIRIS_AI_FEEDBACK_TIMEOUT_MS` | 20000 | One delivery attempt |
| `OSIRIS_AI_HEALTH_TIMEOUT_MS` | 2000 | Shared by health retries and any follow-up readiness probe |
| `OSIRIS_AI_NETWORK_INTERNAL` | true | Compose only. Set false for hosted provider access from the future real AI service |
| `OSIRIS_JURY_MODE` | `true` | `false` disables `/chat` and `/feedback` (404) |
| `OSIRIS_DEMO_MODE` | `false` | `true` enables the browser demo login (`/api/auth/*`) |
| `OSIRIS_SESSION_COOKIE_SECURE` | `true` | `Secure` attribute of the session cookie; `false` only for plain HTTP on a host other than localhost |
| `OSIRIS_WORK_EMAIL_DOMAINS` | `mednumtrust.com` | work addresses are directory data, not personal data |
| `OSIRIS_ALLOWED_LINK_HOSTS` | empty | link hosts allowed in answers |

The official evaluator defaults to a 60-second timeout. The default chat
budget leaves ten seconds for gateway work and transport. Adjust it if the
evaluator is run with a different `--timeout`. The AI URL must use HTTP(S)
without embedded credentials, a query or a fragment.

On invalid configuration, `/api/ready` returns 503 with variable names in
`checks.invalid_variables`. The `config.invalid` log event also lists names
only. Jury routes keep their generic error bodies.
Production refuses `dev-only-` secrets, short tokens and mock mode.

## Code layout

```
apps/web/
├── src/app/                  chat/route.ts · feedback/route.ts · api/health · api/ready · page.tsx
├── src/config/env.ts         Zod configuration
├── src/server/
│   ├── ai/client.ts          AiService interface + HttpAiService (timeouts, mode guard, retries)
│   ├── auth/identity.ts      simulated SSO identity, role ranks
│   ├── contracts/            Ajv validators on the shared JSON Schemas
│   ├── db/                   pg pool + Drizzle table definitions (no migrations here)
│   ├── http/                 body reading, error catalog, official route wrapper
│   ├── monitoring/           JSON logger, telemetry
│   ├── repositories/         identity, conversations, feedback
│   ├── security/             detectors, redaction, output gate
│   ├── services/             chat, feedback, readiness (HTTP-agnostic)
│   └── context.ts            one wiring point (dependency injection for tests)
├── src/types/contracts.generated.ts   generated from contracts/ (npm run contracts:types)
├── tests/{unit,integration,e2e}/
└── Dockerfile                multi-stage, standalone output, non-root user
```

**Migrations stay in `solution/database/migrations`** (one system, applied by
`init`). Drizzle is only the query builder; an integration test fails if the
Drizzle tables and the SQL tables drift apart.

## Development

```bash
cd solution
docker compose -f docker-compose.yml -f compose.stub.yml up -d --build   # stack with the stub
curl -s localhost:8000/api/ready
curl -s localhost:8000/chat -H 'content-type: application/json' \
  -d '{"session_id":"demo","user":{"employee_id":35,"role":"employee"},"message":"Bonjour #stub:sql"}'
```

```bash
cd solution/apps/web
npm ci
npm run typecheck && npm run lint && npm test     # unit tests, no Docker
bash ../../scripts/test-web.sh                    # everything, in an isolated Docker project
```

Toolchain notes: TypeScript 5.9 (because `eslint-config-next` 16 does not
support TypeScript 7 yet), and ESLint 9.39 (ESLint 10 breaks peer
dependencies of `eslint-config-next`; ESLint 9 is deprecated, so upgrade it
once the Next.js config supports 10).

## Known limitations (M1b)

- No browser authentication yet: only the official API exists. The future UI
  will use server sessions (`Identity.source = "session"`, channel `web`).
- The stub is not an AI. With the stub, evaluator scores are meaningless.
- The output gate works on patterns. It cannot recognise another employee's
  salary in free text; that is the AI service's and the database's job.
- On the first request after the AI container stops, a hanging connection is
  reported as 504 `ai_timeout`. Later requests re-check health and report 503
  `ai_unavailable`.
- `next build` type-checks the whole project, so tests are excluded from the
  Docker build context.
