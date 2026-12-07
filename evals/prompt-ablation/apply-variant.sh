#!/usr/bin/env bash
# Apply AGENTS.md pack only (Cursor agent-facing ablation).
# Skills/system stay as on the branch (pruned + enforced).
set -euo pipefail
COND="${1:?A|B|C}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
V="$ROOT/evals/prompt-ablation/variants/$COND"
cp "$V/AGENTS.md" "$ROOT/AGENTS.md"
echo "Applied AGENTS.md condition $COND ($(wc -c < "$ROOT/AGENTS.md") bytes)"
