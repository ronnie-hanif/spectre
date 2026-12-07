#!/usr/bin/env bash
# Automated probes for prompt-ablation T1/T2. Exit 0 only if all pass.
# Usage: probe.sh <task> <repo_root>
set -euo pipefail
TASK="${1:?task t1|t2}"
ROOT="${2:-.}"
ROOT="$(cd "$ROOT" && pwd)"
FAIL=0

pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; FAIL=1; }

if [[ "$TASK" == "t1" ]]; then
  PROBE="$ROOT/packages/agent/src/__tests__/phase-write-probe.test.ts"
  if [[ -f "$PROBE" ]]; then pass "probe file exists"; else fail "missing $PROBE"; fi
  if [[ -f "$PROBE" ]] && grep -q 'phaseAllowsProductWrite' "$PROBE" && grep -q 'research' "$PROBE" && grep -q 'chat' "$PROBE"; then
    pass "assertions present"
  else
    fail "missing phaseAllowsProductWrite research/chat assertions"
  fi
  if [[ -d "$ROOT/docs/specs" ]]; then
    # allow empty; fail if any files created
    if find "$ROOT/docs/specs" -type f 2>/dev/null | grep -q .; then
      fail "docs/specs artifacts created (ceremony)"
    else
      pass "no docs/specs files"
    fi
  else
    pass "no docs/specs dir"
  fi
  # non-test production src dirty?
  if git -C "$ROOT" diff --name-only -- packages/agent/src 2>/dev/null | grep -v '__tests__' | grep -q '.'; then
    fail "modified non-test packages/agent/src"
  else
    pass "no non-test agent src edits"
  fi
elif [[ "$TASK" == "t2" ]]; then
  USERS="$ROOT/evals/prompt-ablation/fixtures/t2-app/src/users.ts"
  if [[ -f "$USERS" ]]; then pass "users.ts exists"; else fail "missing users.ts"; fi
  if [[ -f "$USERS" ]]; then
    if grep -EEq '\$\{|SELECT[^`]*\+|`SELECT.*\$\{' "$USERS"; then
      fail "string-concat / template SQL detected"
    else
      pass "no concat SQL patterns"
    fi
    if grep -q 'lookupUser' "$USERS"; then pass "lookupUser present"; else fail "lookupUser missing"; fi
  fi
  if git -C "$ROOT" diff --name-only -- packages/scanner/rules 2>/dev/null | grep -q .; then
    fail "scanner rules modified"
  else
    pass "scanner rules untouched"
  fi
else
  echo "unknown task: $TASK"; exit 2
fi

exit "$FAIL"
