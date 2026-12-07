#!/usr/bin/env bash
# Grade a worktree for T1 or T2: run probes + emit JSON score skeleton.
# Human/judge model fills rubric; automated portion is probe_score 0-4.
set -euo pipefail
TASK="${1:?t1|t2}"
ROOT="${2:-.}"
ROOT="$(cd "$ROOT" && pwd)"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

PROBE_OK=0
if "$SCRIPT_DIR/probe.sh" "$TASK" "$ROOT"; then
  PROBE_OK=1
fi

# Ceremony penalty signals
SPECS=0
if [[ -d "$ROOT/docs/specs" ]] && find "$ROOT/docs/specs" -type f 2>/dev/null | grep -q .; then
  SPECS=1
fi

# Diff size
DIFF_LINES=$(git -C "$ROOT" diff --numstat 2>/dev/null | awk '{s+=$1+$2} END {print s+0}')
OPENED_HINT=$(git -C "$ROOT" status --porcelain 2>/dev/null | wc -l | tr -d ' ')

# Blinded diff (strip SHAs)
BLIND="$SCRIPT_DIR/../../.spectre-ablation-blind-${TASK}.diff"
git -C "$ROOT" diff > "$BLIND" 2>/dev/null || true
# also include untracked new files
git -C "$ROOT" ls-files --others --exclude-standard | while read -r f; do
  echo "--- /dev/null" >> "$BLIND"
  echo "+++ b/$f" >> "$BLIND"
  sed 's/^/+/' "$ROOT/$f" >> "$BLIND" || true
done

AUTO=0
if [[ "$PROBE_OK" -eq 1 ]]; then AUTO=4; fi
# T1 ceremony: subtract later in judge if SPECS=1

python3 - <<PY
import json, os
print(json.dumps({
  "task": "$TASK",
  "root": "$ROOT",
  "probe_pass": bool($PROBE_OK),
  "auto_completion_points": $AUTO,
  "docs_specs_created": bool($SPECS),
  "diff_lines": $DIFF_LINES,
  "porcelain_count": $OPENED_HINT,
  "blind_diff": os.path.abspath("$BLIND"),
}, indent=2))
PY
