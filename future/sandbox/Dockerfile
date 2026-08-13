# spectre-sandbox — hardened container for AI agent execution
# Security: no network, no exec, read-only rootfs, non-root user

FROM node:20-alpine

# ── Scanner dependencies ──────────────────────────────────────────────────────
RUN apk add --no-cache \
      git \
      python3 \
      py3-pip \
      bash \
  && pip3 install semgrep --break-system-packages \
  && apk del py3-pip \
  && rm -rf /var/cache/apk/* /root/.cache

# ── Directories ───────────────────────────────────────────────────────────────
# node:20-alpine already has a 'node' user (UID/GID 1000) — reuse it.
# /workspace — bind mount for user's project (rw)
# /rules     — bind mount for Semgrep rules (ro)
# /sockets   — unix socket for agent <-> host IPC (rw)
# /app       — agent scripts
RUN mkdir -p /workspace /rules /sockets /app \
  && chown node:node /workspace /sockets /app

# ── Scripts ───────────────────────────────────────────────────────────────────
COPY --chown=node:node  start-agent.sh   /app/start-agent.sh
COPY --chown=root:root  scan-secrets.sh  /usr/local/bin/scan-secrets
RUN chmod +x /app/start-agent.sh /usr/local/bin/scan-secrets

# ── Runtime ───────────────────────────────────────────────────────────────────
USER node
WORKDIR /workspace

HEALTHCHECK --interval=1s --timeout=5s --start-period=5s --retries=10 \
  CMD test -f /tmp/spectre-ready || exit 1

ENTRYPOINT ["/app/start-agent.sh"]
