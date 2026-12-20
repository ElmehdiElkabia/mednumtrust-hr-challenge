#!/usr/bin/env bash
# Runs the API contract tests (no Docker, no network, no LLM).
#   bash solution/scripts/test-contracts.sh
# Needs python3 with jsonschema >= 4.10 (see contracts/tests/requirements.txt).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PYTHON:-python3}"
if ! "$PY" -c 'import jsonschema' 2>/dev/null; then
  echo "jsonschema is not installed for $PY." >&2
  echo "Install it in a virtual environment, e.g.:" >&2
  echo "  python3 -m venv .venv && . .venv/bin/activate && pip install -r $here/contracts/tests/requirements.txt" >&2
  exit 2
fi
exec "$PY" "$here/contracts/tests/test_contracts.py"
