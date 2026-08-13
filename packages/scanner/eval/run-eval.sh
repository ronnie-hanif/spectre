#!/bin/sh
# Spectre rule eval — the test that actually matters.
# Asserts the rules catch known vulns (recall) and stay quiet on clean code
# (precision). Run before every release: `sh packages/scanner/eval/run-eval.sh`

set -e
HERE="$(dirname "$0")"

if ! command -v semgrep >/dev/null 2>&1; then
  echo "ERROR: semgrep not installed. Install with: brew install semgrep" >&2
  exit 1
fi

exec node "$HERE/eval.mjs"
