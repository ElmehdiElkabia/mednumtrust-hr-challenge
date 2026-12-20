# agents-stub — development only

A small Node.js server (no dependencies) that speaks the internal AI contract
v0 (`/v1/chat`, `/v1/feedback/learn`, `/health`, `/ready`). It lets the web
gateway run and be tested before the real `apps/agents` exists.

**It is not an AI.** It returns the synthetic payloads from
`solution/contracts/examples`. Nothing it produces is a measurement.

## Safety rules

- It runs only when you ask for it: `compose.stub.yml` sets
  `OSIRIS_AI_MODE=mock`. The base `docker-compose.yml` never contains it.
- `/health` and `/ready` report `"mode": "mock"`. `apps/web` refuses to use a
  service whose mode differs from `OSIRIS_AI_MODE`, and production
  configuration refuses `mock` entirely.
- The scenario comes **only** from an explicit marker in the message (or
  correction). Questions, question ids and users are never inspected.
- Every answer starts with `[STUB]`. `telemetry.llm` is always `null`: no
  model, no tokens, no cost.
- Learning is never claimed. Feedback returns `ignored` unless the test
  marker `#stub:learned` (or `#stub:rejected`) is present.
- Internal port 8001 on the `backend` network only; never published.

## Run

```bash
cd solution
docker compose -f docker-compose.yml -f compose.stub.yml up -d --build
```

Standalone: `OSIRIS_INTERNAL_API_TOKEN=<16+ chars> node tools/agents-stub/server.mjs`
(port `STUB_PORT`, default 8001).

## Markers

| Marker in the message | Result |
|---|---|
| none | generic `[STUB]` conversational answer |
| `#stub:sql` `#stub:document` `#stub:hybrid` | the matching example answer |
| `#stub:refusal` `#stub:clarification` `#stub:abstention` `#stub:followup` | the matching example answer |
| `#stub:prefer-en` / `#stub:prefer-fr` | sets the language preference through `memory_updates` |
| `#stub:history` | answers `history=<n> lang=<preference>` (shows what the gateway sent) |
| `#stub:metadata` | omits nullable answer fields and adds private diagnostic fields |
| `#stub:timeout` | waits `STUB_TIMEOUT_DELAY_MS` (default 35 s) |
| `#stub:unavailable` / `#stub:error500` | HTTP 503 / 500 with `internal/error` |
| `#stub:invalid` / `#stub:wrong-message-id` / `#stub:rows201` | response that breaks the contract |
| `#stub:leak` / `#stub:bad-sql` | synthetic restricted-looking output, to test the output gate |

In `/v1/feedback/learn` the same markers go in `correction`, plus
`#stub:learned` and `#stub:rejected`.

## Remove

Delete this folder and `compose.stub.yml` once `apps/agents` is integrated, or
keep them for gateway tests. The jury never uses them.
