#!/usr/bin/env bash
# Runs every database test file inside the test container. Exit 1 if any fails.
set -uo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
status=0
for t in "$dir"/test_*.sh; do
  printf '\n######## %s\n' "$(basename "$t")"
  bash "$t" || status=1
done
exit "$status"
