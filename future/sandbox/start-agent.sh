#!/bin/sh
# Spectre sandbox entrypoint — runs as UID 1000 (sandbox user)
# 1. Validates environment
# 2. Starts scanner (inotify watch on /workspace)
# 3. Installs git pre-commit hook if .git exists
# 4. Writes /tmp/spectre-ready → Docker HEALTHCHECK passes
# 5. Blocks (tail -f /dev/null) keeping container alive

set -e

READY_FILE="/tmp/spectre-ready"
WORKSPACE="${WORKSPACE:-/workspace}"
SESSION="${SPECTRE_SESSION:-unknown}"

log() { echo "[spectre] $1" >&2; }

log "Starting sandbox session: $SESSION"
log "Workspace: $WORKSPACE"

# ── Validate workspace ────────────────────────────────────────────────────────
if [ ! -d "$WORKSPACE" ]; then
  log "ERROR: workspace not mounted at $WORKSPACE"
  exit 1
fi

# ── Install git pre-commit hook ───────────────────────────────────────────────
if [ -d "$WORKSPACE/.git" ]; then
  mkdir -p "$WORKSPACE/.git/hooks"
  cat > "$WORKSPACE/.git/hooks/pre-commit" << 'HOOK'
#!/bin/sh
# Installed by Spectre — blocks commits containing secrets
scan-secrets --staged --fail-on-detect
HOOK
  chmod +x "$WORKSPACE/.git/hooks/pre-commit"
  log "Pre-commit hook installed"
fi

# ── Signal ready ──────────────────────────────────────────────────────────────
touch "$READY_FILE"
log "Sandbox ready (session: $SESSION)"

# ── Keep alive ────────────────────────────────────────────────────────────────
# The container stays running until `docker stop` is called by spawn.ts cleanup
exec tail -f /dev/null
