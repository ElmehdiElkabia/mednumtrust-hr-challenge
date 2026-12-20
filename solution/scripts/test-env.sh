#!/usr/bin/env bash
# =============================================================================
# Isolated test environment with the REAL AI engine (no stub).
#
#   bash scripts/test-env.sh up            # create secrets, build, start, wait until ready
#   bash scripts/test-env.sh run CMD...    # run a host check against this environment
#   bash scripts/test-env.sh compose ARGS  # docker compose on this environment
#   bash scripts/test-env.sh down          # remove its containers, networks and volume
#
# Uses the Ollama that runs on this computer (compose.host-ollama.yml). Set
# OSIRIS_TEST_OLLAMA=container to test the jury setup, with Ollama in Docker.
#
# Safety: own Compose project (the name must contain "test"), own volume, random
# secrets in .env.test (ignored by Git), loopback-only ports 8100 and 55432. The
# developer stack (project "osiris") and its data are never touched.
# =============================================================================
set -euo pipefail

SOLUTION_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="${OSIRIS_AITEST_PROJECT:-osiris-aitest}"
ENV_FILE="$SOLUTION_DIR/.env.test"
WEB_PORT="${OSIRIS_TEST_WEB_PORT:-8100}"
DB_PORT_HOST="${OSIRIS_TEST_DB_PORT:-55432}"
[[ "$PROJECT" == *test* ]] || { echo "refusing to run: project name '$PROJECT' must contain 'test'" >&2; exit 2; }

rand() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
create_env() {
  [[ -f "$ENV_FILE" ]] && return
  (
    umask 077
    {
      echo "POSTGRES_DB=osiris_test"
      echo "POSTGRES_SUPERUSER=osiris_bootstrap"
      for name in POSTGRES_SUPERUSER_PASSWORD OSIRIS_WEB_DB_PASSWORD OSIRIS_AI_DB_PASSWORD OSIRIS_READER_DB_PASSWORD \
        OSIRIS_INGESTION_DB_PASSWORD OSIRIS_AGENT_DB_PASSWORD OSIRIS_AGENT_MEMORY_DB_PASSWORD \
        OSIRIS_AGENT_WRITER_DB_PASSWORD OSIRIS_INTERNAL_API_TOKEN; do
        echo "$name=test-$(rand)"
      done
      echo "OSIRIS_ENVIRONMENT=test"
    } >"$ENV_FILE"
  )
  echo "created $ENV_FILE (random test secrets)"
}

P() {
  local files=(-f "$SOLUTION_DIR/docker-compose.yml")
  [[ "${OSIRIS_TEST_OLLAMA:-host}" == container ]] || files+=(-f "$SOLUTION_DIR/compose.host-ollama.yml")
  files+=(-f "$SOLUTION_DIR/scripts/compose.aitest.yml")
  docker compose --project-directory "$SOLUTION_DIR" "${files[@]}" --env-file "$ENV_FILE" -p "$PROJECT" "$@"
}

wait_ready() {
  local url="http://127.0.0.1:$WEB_PORT/api/ready" start=$SECONDS
  until curl -fsS -m 5 -o /dev/null "$url" 2>/dev/null; do
    if (( SECONDS - start > ${OSIRIS_TEST_READY_TIMEOUT:-600} )); then
      echo "not ready after $((SECONDS - start))s: $(curl -s -m 5 "$url")" >&2
      P ps -a >&2; return 1
    fi
    sleep 2
  done
  echo "ready after $((SECONDS - start))s: $(curl -s -m 5 "$url")"
}

case "${1:-}" in
  up)
    create_env
    P up -d --build
    wait_ready
    ;;
  wait) wait_ready ;;
  run)
    shift
    create_env
    set -a; # shellcheck disable=SC1090
    . "$ENV_FILE"; set +a
    # The HR agent settings (config.Settings): the environment wins over solution/.env.
    export APP_NAME=OSIRIS_HR_AGENT APP_ENV=test DEBUG=false LLM_MODEL="${LLM_MODEL:-qwen2.5:3b}" \
      EMBEDDING_MODEL="${EMBEDDING_MODEL:-qwen3-embedding:0.6b}" OLLAMA_BASE_URL=http://localhost:11434 \
      LLM_TEMPERATURE=0.1 LLM_CONTEXT_LENGTH=3072 LLM_TIMEOUT=60 OBSIDIAN_VAULT_PATH=./hr_brain OBSIDIAN_ENABLED=false \
      REFERENCE_DATE=2026-12-01 DB_HOST=127.0.0.1 DB_PORT="$DB_PORT_HOST" DB_NAME="$POSTGRES_DB" DB_USER=chatbot_ro \
      DB_PASSWORD="$OSIRIS_AGENT_DB_PASSWORD" DB_MEMORY_PASSWORD="$OSIRIS_AGENT_MEMORY_DB_PASSWORD" \
      DB_ADMIN_USER="$POSTGRES_SUPERUSER" DB_ADMIN_PASSWORD="$POSTGRES_SUPERUSER_PASSWORD" \
      DB_WRITER_USER=knowledge_writer DB_WRITER_PASSWORD="$OSIRIS_AGENT_WRITER_DB_PASSWORD" \
      OSIRIS_TEST_URL="http://127.0.0.1:$WEB_PORT"
    exec "$@"
    ;;
  compose) shift; create_env; P "$@" ;;
  down) create_env; P down -v --remove-orphans ;;
  *) sed -n '3,9p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
