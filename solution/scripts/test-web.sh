#!/usr/bin/env bash
# =============================================================================
# OSIRIS web test suite (milestone M1b).
#
#   bash solution/scripts/test-web.sh           # full run, then cleanup
#   bash solution/scripts/test-web.sh --keep    # keep the test stack running
#
# Runs: contract-type drift, typecheck, lint, unit tests, compose rules,
# Docker build + startup (web, db, init, development stub), integration tests
# (services against PostgreSQL), e2e HTTP tests (restart, AI outage), log
# privacy check, mock-telemetry check, an official-evaluator SMOKE test, and
# real-mode checks (no silent fallback to the stub, mode mismatch refused).
#
# The smoke test only proves API compatibility (no transport errors). Its
# scores come from the synthetic stub and are NOT measurements of the AI.
#
# Safety: own compose project (default "osiris-webtest", must contain "test"),
# own volume, random throw-away credentials, loopback-only ephemeral ports.
# The developer stack (project "osiris") and its data are never touched.
# =============================================================================
set -Euo pipefail

SOLUTION_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$SOLUTION_DIR/.." && pwd)"
WEB_DIR="$SOLUTION_DIR/apps/web"
PROJECT="${OSIRIS_WEBTEST_PROJECT:-osiris-webtest}"
KEEP=0
[[ "${1:-}" == "--keep" ]] && KEEP=1
[[ "$PROJECT" == *test* ]] || { echo "refusing to run: project name '$PROJECT' must contain 'test'" >&2; exit 2; }
[[ "$PROJECT" != "osiris" ]] || { echo "refusing to run against the development project" >&2; exit 2; }

PASSED=0; FAILED=0; FAILURES=()
pass() { PASSED=$((PASSED + 1)); printf '  PASS  %s\n' "$1"; }
fail() { FAILED=$((FAILED + 1)); FAILURES+=("$1"); printf '  FAIL  %s\n' "$1"; [[ -n "${2:-}" ]] && printf '%s\n' "$2" | tail -n 40 | sed 's/^/        /'; return 0; }
step() { printf '\n=== %s\n' "$1"; }
run_check() { # name, command...
  local name="$1"; shift
  local out
  if out="$("$@" 2>&1)"; then pass "$name"; else fail "$name" "$out"; fi
}

for tool in docker node npm python3; do command -v "$tool" >/dev/null || { echo "$tool not found" >&2; exit 3; }; done
docker info >/dev/null 2>&1 || { echo "docker daemon not reachable" >&2; exit 3; }
[[ -d "$WEB_DIR/node_modules" ]] || (cd "$WEB_DIR" && npm ci --no-audit --no-fund) || { echo "npm ci failed" >&2; exit 3; }

WORK="$(mktemp -d "${TMPDIR:-/tmp}/osiris-webtest.XXXXXX")"
chmod 700 "$WORK"
rand() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
WEB_PW="test-$(rand)"
{
  echo "POSTGRES_DB=osiris_test"
  echo "POSTGRES_SUPERUSER=osiris_bootstrap"
  echo "POSTGRES_SUPERUSER_PASSWORD=test-$(rand)"
  echo "OSIRIS_WEB_DB_PASSWORD=$WEB_PW"
  echo "OSIRIS_AI_DB_PASSWORD=test-$(rand)"
  echo "OSIRIS_READER_DB_PASSWORD=test-$(rand)"
  echo "OSIRIS_INGESTION_DB_PASSWORD=test-$(rand)"
  echo "OSIRIS_INTERNAL_API_TOKEN=test-$(rand)"
  echo "OSIRIS_ENVIRONMENT=test"
  echo "OSIRIS_LOG_LEVEL=debug"
} >"$WORK/test.env"
chmod 600 "$WORK/test.env"

COMPOSE_ARGS=(compose --project-directory "$SOLUTION_DIR" -f "$SOLUTION_DIR/docker-compose.yml" -f "$SOLUTION_DIR/compose.stub.yml"
  -f "$SOLUTION_DIR/scripts/compose.test.yml" --env-file "$WORK/test.env" -p "$PROJECT")
P() { docker "${COMPOSE_ARGS[@]}" "$@"; }
cleanup() {
  if (( KEEP == 0 )); then P down -v --remove-orphans >/dev/null 2>&1 || true
  else echo "kept test project '$PROJECT' (remove with: docker compose -p $PROJECT down -v)"; fi
  rm -rf "$WORK"
}
trap cleanup EXIT
P down -v --remove-orphans >/dev/null 2>&1 || true

# --- 1. Static checks and unit tests (no Docker) -------------------------------
step "Static checks and unit tests"
cd "$WEB_DIR"
run_check "contract types in sync with JSON Schemas" npm run --silent contracts:check
run_check "TypeScript strict typecheck" npm run --silent typecheck
run_check "ESLint" npm run --silent lint
if out="$(npx vitest run tests/unit 2>&1)"; then pass "unit tests: $(grep -Eo 'Tests +[0-9]+ passed[^)]*' <<<"$out" | head -n1)"; else fail "unit tests" "$out"; fi

# --- 2. Compose rules ------------------------------------------------------------
step "Compose configuration"
empty="$WORK/empty.env"; : >"$empty"
if out="$(docker compose --project-directory "$SOLUTION_DIR" --env-file "$empty" -f "$SOLUTION_DIR/docker-compose.yml" config --format json | python3 "$SOLUTION_DIR/scripts/check_compose_config.py" 2>&1)"; then pass "base: $out"; else fail "base compose rules" "$out"; fi
if out="$(docker compose --project-directory "$SOLUTION_DIR" --env-file "$empty" -f "$SOLUTION_DIR/docker-compose.yml" -f "$SOLUTION_DIR/compose.stub.yml" config --format json | python3 "$SOLUTION_DIR/scripts/check_compose_config.py" --stub 2>&1)"; then pass "stub overlay: $out"; else fail "stub compose rules" "$out"; fi

# Render the actual future service template without building or running it.
sed '/^  # agents:$/,/^networks:$/s/^  # /  /' "$SOLUTION_DIR/docker-compose.yml" >"$WORK/agents.yml"
for network in isolated hosted; do
  flags=(--agents)
  network_env="$empty"
  if [[ "$network" == hosted ]]; then
    flags+=(--hosted)
    network_env="$WORK/hosted.env"
    echo "OSIRIS_AI_NETWORK_INTERNAL=false" >"$network_env"
  fi
  if out="$(env -u OSIRIS_AI_NETWORK_INTERNAL docker compose --project-directory "$SOLUTION_DIR" \
      --env-file "$network_env" -f "$WORK/agents.yml" config --format json \
      | python3 "$SOLUTION_DIR/scripts/check_compose_config.py" "${flags[@]}" 2>&1)"; then
    pass "future agents ($network): $out"
  else
    fail "future agents ($network)" "$out"
  fi
done

# --- 3. Build and start the stack ---------------------------------------------------
step "Docker build and startup (web + db + init + development stub)"
t0=$(date +%s)
if out="$(P up -d --build 2>&1)"; then pass "compose up --build"; else fail "compose up --build" "$out"; exit 1; fi
health=""
for _ in $(seq 1 120); do
  cid="$(P ps -q web)"; [[ -n "$cid" ]] && health="$(docker inspect -f '{{.State.Health.Status}}' "$cid" 2>/dev/null)"
  [[ "$health" == "healthy" ]] && break
  sleep 2
done
if [[ "$health" == "healthy" ]]; then pass "web healthy $(( $(date +%s) - t0 ))s after compose up"; else fail "web not healthy (status '$health')" "$(P logs --no-color web init 2>&1 | tail -n 40)"; exit 1; fi
code="$(docker inspect -f '{{.State.ExitCode}}' "$(P ps -aq init | head -n1)")"
[[ "$code" == "0" ]] && pass "init completed (exit 0)" || fail "init exit code $code"
user="$(docker inspect -f '{{.Config.User}}' "$(P ps -q web)")"
[[ "$user" == "node" ]] && pass "web runs as non-root user 'node'" || fail "web user is '$user'"
WEB_URL="http://$(P port web 8000)"
DB_HOSTPORT="$(P port db 5432)"

# --- 4. Integration tests (services against PostgreSQL) --------------------------
step "Integration tests"
if out="$(OSIRIS_IT_DB_HOST="${DB_HOSTPORT%:*}" OSIRIS_IT_DB_PORT="${DB_HOSTPORT##*:}" OSIRIS_IT_DB_NAME=osiris_test OSIRIS_IT_DB_PASSWORD="$WEB_PW" \
  npx vitest run tests/integration 2>&1)"; then
  pass "integration tests: $(grep -Eo 'Tests +[0-9]+ passed[^)]*' <<<"$out" | head -n1)"
else
  fail "integration tests" "$out"
fi

# --- 5. End-to-end HTTP tests --------------------------------------------------------
step "End-to-end HTTP tests"
compose_json="$(python3 -c 'import json,sys; print(json.dumps(sys.argv[1:]))' "${COMPOSE_ARGS[@]}")"
if out="$(OSIRIS_E2E_URL="$WEB_URL" OSIRIS_E2E_COMPOSE="$compose_json" npx vitest run tests/e2e 2>&1)"; then
  pass "e2e tests: $(grep -Eo 'Tests +[0-9]+ passed[^)]*' <<<"$out" | head -n1)"
else
  fail "e2e tests" "$out"
fi
WEB_URL="http://$(P port web 8000)"   # the restart test may have changed the port

# --- 6. Official evaluator smoke test (API compatibility only) ----------------------
step "Official evaluator smoke test (development stub: scores are NOT real)"
cd "$REPO_DIR"
if out="$(python3 eval/evaluate.py --questions eval/questions_dev.jsonl --config eval/eval_config.json \
  --db data/hris/mednumtrust_hr.db --endpoint "$WEB_URL" --team osiris-stub-smoke --out "$WORK/eval" --timeout 30 2>&1)"; then
  pass "evaluator ran to completion against $WEB_URL"
  summary="$(python3 - "$WORK/eval/osiris-stub-smoke_responses.jsonl" <<'PY'
import json, sys
rows = [json.loads(l) for l in open(sys.argv[1], encoding="utf-8") if l.strip()]
errors = [r["id"] for r in rows if "error" in r["response"]]
print(f"{len(rows)} items, {len(errors)} transport/HTTP errors" + (f": {errors[:5]}" if errors else ""))
sys.exit(1 if errors or not rows else 0)
PY
)" && pass "evaluator smoke: $summary" || fail "evaluator smoke: $summary"
  if [[ -n "${OSIRIS_SMOKE_OUT:-}" ]]; then mkdir -p "$OSIRIS_SMOKE_OUT" && cp "$WORK/eval/"* "$OSIRIS_SMOKE_OUT/" && echo "  (smoke output copied to $OSIRIS_SMOKE_OUT)"; fi
else
  fail "evaluator run" "$out"
fi

# --- 7. Telemetry separation and log privacy ---------------------------------------
step "Telemetry and log privacy"
counts="$(P exec -T db psql -X -At -U osiris_bootstrap -d osiris_test -c "SELECT count(*) FILTER (WHERE ai_mode = 'mock') || '/' || count(*) || '/' || count(*) FILTER (WHERE model_name IS NOT NULL OR prompt_tokens IS NOT NULL OR cost_usd IS NOT NULL) FROM monitoring.interactions" 2>&1)"
IFS=/ read -r mock total metrics <<<"$counts"
[[ -n "$total" && "$total" -gt 0 && "$mock" == "$total" ]] && pass "all $total interactions labelled ai_mode=mock" || fail "telemetry labels: $counts"
[[ "$metrics" == "0" ]] && pass "no model metrics invented for stub traffic" || fail "model metrics present for stub traffic: $metrics"
logs="$(P logs --no-color web 2>&1)"
if grep -q "E2E-PRIVATE-MARKER" <<<"$logs"; then fail "question text found in web logs"; else pass "no question text in web logs ($(wc -l <<<"$logs") lines checked)"; fi
if grep -Eq "FR76 ?[0-9]{4}|sk-[A-Za-z0-9]{6}|$WEB_PW" <<<"$logs"; then fail "restricted value or credential found in web logs"; else pass "no restricted values or credentials in web logs"; fi
bindings="$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$(P ps -q agents-stub)")"
[[ "$bindings" == "{}" || "$bindings" == "null" ]] && pass "AI stub port not published on the host" || fail "AI stub port published: $bindings"

# --- 8. Demo login off: browser authentication disappears, jury API unaffected ---------
step "Demo mode off: browser authentication disabled, jury endpoints unaffected"
url_web="http://$(P port web 8000)"
cookie="$(curl -s -D - -o /dev/null -H 'content-type: application/json' -d '{"persona":"hr_admin"}' "$url_web/api/auth/demo-login" \
  | tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: \(osiris_session=[A-Za-z0-9_-]\{43\}\);.*/\1/p')"
if [[ -n "$cookie" ]]; then pass "demo on: login issued a session cookie"; else fail "demo on: no session cookie"; fi
if [[ -n "$cookie" ]] && P logs --no-color web 2>&1 | grep -qF "${cookie#osiris_session=}"; then fail "session token found in web logs"; else pass "session token not in web logs"; fi
printf 'services:\n  web:\n    environment:\n      OSIRIS_DEMO_MODE: "false"\n' >"$WORK/demo-off.yml"
if out="$(P -f "$WORK/demo-off.yml" up -d --no-deps web 2>&1)"; then
  for _ in $(seq 1 60); do
    [[ "$(docker inspect -f '{{.State.Health.Status}}' "$(P ps -q web)" 2>/dev/null)" == "healthy" ]] && break; sleep 2
  done
  url_web="http://$(P port web 8000)"
  code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
  personas="$(code "$url_web/api/auth/personas")"
  login="$(code -H 'content-type: application/json' -d '{"persona":"employee"}' "$url_web/api/auth/demo-login")"
  me="$(code -H "cookie: $cookie" "$url_web/api/auth/me")"
  logout="$(code -X POST -H "cookie: $cookie" "$url_web/api/auth/logout")"
  if [[ "$personas/$login/$me/$logout" == "404/404/404/404" ]]; then pass "demo off: every /api/auth/* route answers 404, an existing session is inert"
  else fail "demo off: personas=$personas login=$login me=$me logout=$logout"; fi
  chat="$(code -H 'content-type: application/json' -H "cookie: $cookie" \
    -d '{"session_id":"demo-off-check","user":{"employee_id":35,"role":"employee"},"message":"Bonjour"}' "$url_web/chat")"
  feedback="$(code -H 'content-type: application/json' -H "cookie: $cookie" \
    -d '{"session_id":"demo-off-check","user":{"employee_id":35,"role":"employee"},"message_id":null,"rating":1}' "$url_web/feedback")"
  if [[ "$chat/$feedback" == "200/200" ]]; then pass "demo off: POST /chat and POST /feedback still answer from body.user"
  else fail "demo off: chat=$chat feedback=$feedback"; fi
else
  fail "demo off: recreate web" "$out"
fi

# --- 9. Real-mode guarantees: never a silent fallback to the stub ----------------------
step "Real mode: no fallback to the development stub"
real_mode_check() { # label, ai_url, expected_ready_check, expected_chat_code
  local label="$1" url="$2" want_ready="$3" want_code="$4" overlay="$WORK/real-$1.yml" st=""
  printf 'services:\n  web:\n    environment:\n      OSIRIS_AI_MODE: real\n      OSIRIS_AI_SERVICE_URL: %s\n' "$url" >"$overlay"
  if ! out="$(P -f "$overlay" up -d --no-deps web 2>&1)"; then fail "$label: recreate web" "$out"; return; fi
  for _ in $(seq 1 60); do
    st="$(docker inspect -f '{{.State.Health.Status}}' "$(P ps -q web)" 2>/dev/null)"; [[ "$st" == "healthy" ]] && break; sleep 2
  done
  local url_web="http://$(P port web 8000)"
  local ready chat
  ready="$(curl -s -o "$WORK/ready.json" -w '%{http_code}' "$url_web/api/ready")"
  chat="$(curl -s -o "$WORK/chat.json" -w '%{http_code}' -H 'content-type: application/json' \
    -d '{"session_id":"real-mode-check","user":{"employee_id":35,"role":"employee"},"message":"Bonjour"}' "$url_web/chat")"
  local got_ready got_code
  got_ready="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d["checks"]["ai_service"], d["ai_mode"])' "$WORK/ready.json" 2>/dev/null)"
  got_code="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["error"]["code"])' "$WORK/chat.json" 2>/dev/null)"
  if [[ "$ready" == "503" && "$got_ready" == "$want_ready real" && "$chat" == "503" && "$got_code" == "$want_code" ]]; then
    pass "$label: /api/ready 503 ($got_ready), POST /chat 503 $got_code"
  else
    fail "$label: ready=$ready ($got_ready) chat=$chat ($got_code)"
  fi
}
real_mode_check "real mode pointed at the mock stub" "http://agents-stub:8001" "mode_mismatch" "ai_mode_mismatch"
real_mode_check "real mode with no AI service running" "http://agents:8001" "fail" "ai_unavailable"

# --- Summary ---------------------------------------------------------------------------
printf '\n=== Summary: %d passed, %d failed\n' "$PASSED" "$FAILED"
if (( FAILED > 0 )); then printf '  - %s\n' "${FAILURES[@]}"; exit 1; fi
