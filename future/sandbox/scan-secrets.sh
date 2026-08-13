#!/bin/sh
# scan-secrets — called by git pre-commit hook inside the sandbox
# Scans staged files for secrets before any commit is allowed.
# Exit 1 blocks the commit; exit 0 allows it.

WORKSPACE="${WORKSPACE:-/workspace}"
STAGED_FLAG=0
FAIL_FLAG=0

for arg in "$@"; do
  case "$arg" in
    --staged)       STAGED_FLAG=1 ;;
    --fail-on-detect) FAIL_FLAG=1 ;;
  esac
done

# Get staged files if running in pre-commit context
if [ "$STAGED_FLAG" = "1" ]; then
  FILES=$(git -C "$WORKSPACE" diff --cached --name-only 2>/dev/null \
          | grep -E '\.(ts|tsx|js|jsx|mjs|py|go|rb|php|env|json|yaml|yml)$')
else
  FILES=$(find "$WORKSPACE" -type f \
          | grep -E '\.(ts|tsx|js|jsx|mjs|py|go|rb|php|env|json|yaml|yml)$' \
          | grep -v node_modules | grep -v .git | grep -v dist)
fi

if [ -z "$FILES" ]; then
  exit 0
fi

FOUND=0

for file in $FILES; do
  full="$WORKSPACE/$file"
  [ -f "$full" ] || full="$file"
  [ -f "$full" ] || continue

  # Pattern matching for common secret formats
  if grep -qE \
    'sk-ant-[a-zA-Z0-9\-_]{40,}|sk-[a-zA-Z0-9]{48}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{36,}|-----BEGIN (RSA |EC )?PRIVATE KEY-----|xox[baprs]-[A-Za-z0-9\-]{10,}' \
    "$full" 2>/dev/null; then

    echo "[spectre] SECRET DETECTED: $file"
    echo "          Move credentials to environment variables."
    FOUND=1
  fi
done

if [ "$FOUND" = "1" ] && [ "$FAIL_FLAG" = "1" ]; then
  echo ""
  echo "[spectre] Commit blocked. Fix the above issues and try again."
  echo "          Run: spectre report --format text"
  exit 1
fi

exit 0
