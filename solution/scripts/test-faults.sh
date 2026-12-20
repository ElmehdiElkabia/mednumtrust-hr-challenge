#!/usr/bin/env bash
# =============================================================================
# What happens when a part fails. Needs the environment of scripts/test-env.sh.
#
#   bash scripts/test-env.sh up && bash scripts/test-faults.sh
#
# Model server unreachable, model that answers nonsense, database stopped, AI
# service killed, full restart, missing secrets. A failure must give an error
# status, never an invented answer, and the service must come back by itself.
# =============================================================================
set -uo pipefail

cd "$(dirname "$0")/.."
PYTHON="${PYTHON:-.venv-test/bin/python}"
URL="http://127.0.0.1:${OSIRIS_TEST_WEB_PORT:-8100}"
BROKEN_PORT=18999
PASSED=0; FAILED=0
env_() { bash scripts/test-env.sh "$@"; }
check() { # name, expected, found
  if [[ "$3" =~ ^($2)$ ]]; then PASSED=$((PASSED + 1)); echo "PASS  $1 ($3)"
  else FAILED=$((FAILED + 1)); echo "FAIL  $1: expected $2, found $3"; fi
}
# Prints "status" plus "+answer" when the reply has an answer.
ask() {
  curl -s -m 70 -w '\n%{http_code}' -H 'content-type: application/json' "$URL/chat" -d "{\"session_id\": \"fault-$RANDOM$RANDOM\",
    \"user\": {\"employee_id\": 35, \"role\": \"employee\"}, \"message\": \"$1\"}" |
    "$PYTHON" -c 'import json, sys
*body, status = sys.stdin.read().rsplit("\n", 1)
print(status + ("+answer" if "answer" in json.loads(body[0] or "{}") else ""))'
}
code() { curl -s -m 10 -o /dev/null -w '%{http_code}' "$URL$1"; }
until_code() { # path, code, seconds
  local start=$SECONDS
  until [[ "$(code "$1")" == "$2" ]]; do (( SECONDS - start > $3 )) && return 1; sleep 1; done
}
agents_with_model() { # url of the model server
  OSIRIS_HOST_OLLAMA_URL="$1" env_ compose up -d --no-deps --no-build agents >/dev/null 2>&1
  local start=$SECONDS
  until [[ "$(env_ compose ps agents --format '{{.Health}}')" == healthy ]]; do (( SECONDS - start > 90 )) && break; sleep 1; done
}
POLICY="Quel est le plafond de remboursement d'une nuit d'hôtel à Paris ?"
VAGUE="Combien de formations sont proposées aux salariés ?"

env_ wait >/dev/null || { echo "the test environment is not running" >&2; exit 2; }

echo "== Model server unreachable"
agents_with_model "http://host.docker.internal:9"
check "/api/ready says no" 503 "$(code /api/ready)"
check "web stays alive" 200 "$(code /api/health)"
check "question that needs a model: error, no answer" "50[234]" "$(ask "$POLICY")"

echo "== Model that answers nonsense"
# Docker Desktop forwards host.docker.internal to 127.0.0.1. On Linux it is the address of the Docker bridge.
BIND=127.0.0.1
[[ "$(uname -s)" == Linux ]] && BIND="$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}')"
SENT="$(mktemp)"
REAL_OLLAMA_URL="http://$BIND:11434" "$PYTHON" scripts/broken_model.py "$BROKEN_PORT" "$BIND" >"$SENT" & BROKEN=$!
trap 'kill "$BROKEN" 2>/dev/null; rm -f "$SENT"' EXIT
agents_with_model "http://host.docker.internal:$BROKEN_PORT"
check "unreadable model reply: error, no answer" "50[234]" "$(ask "$VAGUE")"
# Without this, a server that cannot be reached would pass the check above.
check "the nonsense was really received" "[1-9][0-9]*" "$(grep -c nonsense "$SENT")"
kill "$BROKEN" 2>/dev/null; wait "$BROKEN" 2>/dev/null

echo "== Back to the real model"
agents_with_model "http://host.docker.internal:11434"
until_code /api/ready 200 90
check "ready again" 200 "$(code /api/ready)"
check "real answer again" "200\+answer" "$(ask "$POLICY")"

echo "== Database stopped, then started"
env_ compose stop db >/dev/null 2>&1
check "/api/ready says no" 503 "$(code /api/ready)"
check "question: error, no answer" "50[0-9]" "$(ask "$POLICY")"
env_ compose start db >/dev/null 2>&1
until_code /api/ready 200 90
check "ready again without restarting anything else" 200 "$(code /api/ready)"
check "real answer again" "200\+answer" "$(ask "$POLICY")"

echo "== AI service killed"
before="$(docker inspect -f '{{.RestartCount}}' "$(env_ compose ps -q agents)")"
env_ compose exec -T agents python -c 'import os; os.kill(1, 15)' >/dev/null 2>&1
start=$SECONDS
until (( $(docker inspect -f '{{.RestartCount}}' "$(env_ compose ps -aq agents)") > before )); do (( SECONDS - start > 60 )) && break; sleep 1; done
until_code /api/ready 200 90
check "Docker started it again" "$((before + 1))" "$(docker inspect -f '{{.RestartCount}}' "$(env_ compose ps -aq agents)")"
check "real answer again" "200\+answer" "$(ask "$POLICY")"

echo "== Every container restarted, a learned word is kept"
learned() { env_ run "$PYTHON" scripts/learn_word.py "$1"; }
check "HR teaches a word" learned "$(learned teach)"
env_ compose restart db web agents >/dev/null 2>&1
until_code /api/ready 200 120
check "ready again" 200 "$(code /api/ready)"
check "real answer again" "200\+answer" "$(ask "$POLICY")"
check "the word is still known, in a new session, with the right count" right "$(learned ask)"

echo "== Missing secrets"
out="$(env_ compose run --rm --no-deps -T -e OSIRIS_INTERNAL_API_TOKEN= agents 2>&1)"; status=$?
check "AI service refuses to start without its token" "[1-9][0-9]*" "$status"
check "the message names the variable" found "$(grep -qi 'osiris_internal_api_token' <<<"$out" && echo found || echo "not named")"
out="$(env_ compose run --rm --no-deps -T -e DB_PASSWORD= agents-init 2>&1)"; status=$?
check "setup refuses to run without the database password" "[1-9][0-9]*" "$status"
check "the message names the variable" found "$(grep -q 'DB_PASSWORD' <<<"$out" && echo found || echo "not named")"

printf '\nfault tests: %d passed, %d failed\n' "$PASSED" "$FAILED"
(( FAILED == 0 ))
