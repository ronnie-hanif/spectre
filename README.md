# Spectre

**Secure vibe coding harness.** Build fast. Ship safely.

Spectre wraps your AI coding agent in a hardened sandbox, scans every file write for security vulnerabilities in real time, blocks secrets from reaching git, and enforces a security gate before any deploy. It's designed for developers who move fast and want the safety net built in — not bolted on after.

---

## What it does

| Layer | What happens |
|---|---|
| **Sandbox** | Every session runs in an isolated Docker container. No network egress, no system exec, no credential access. The agent can only touch your project files. |
| **Real-time scanner** | Every file write triggers SAST analysis (Semgrep) + OWASP top 10 checks. Findings are surfaced inline with plain-language explanations — not just rule IDs. |
| **Secret detection** | A pre-commit hook scans every staged file for API keys, tokens, and high-entropy strings. Commits are blocked until secrets are moved to env vars. |
| **Pre-deploy gate** | Before any deploy, Spectre runs a full audit: dependency CVEs, auth/authz review, HTTP header checks, license scan. Generates a security scorecard. |

---

## Quick start

```bash
# Install
npm install -g spectre-cli

# Start a session in your project
cd my-project
spectre start

# The sandbox is now active. Use your AI agent as normal.
# Spectre runs in the background — you'll see findings inline.
```

Requires Docker Desktop (Mac/Windows) or Docker Engine (Linux).

---

## Architecture

Spectre is a pnpm monorepo with five packages:

```
packages/
  cli/          # spectre start / spectre status / spectre report
  sandbox/      # Docker image + spawn orchestrator
  scanner/      # Semgrep daemon + secret detector + OWASP rules
  agent/        # Unix socket server inside the container
  host-proxy/   # LLM API proxy on the host (only thing with network access)
  shared/       # Types, constants, IPC protocol

apps/
  vscode-extension/   # VS Code sidebar + inline annotations
  web-dashboard/      # Security scorecard UI (optional)
```

---

## Security model

The core principle: **the AI agent is untrusted by default.**

- The agent process runs as UID 1000 with `--cap-drop ALL`
- Network is `--network none` — all LLM calls are proxied through the host
- The root filesystem is `--read-only` — writes only to `/workspace` and `/tmp`
- A custom seccomp profile blocks `execve`, `ptrace`, `mount`, `bpf`, and namespace syscalls
- Resource limits: 512MB RAM, 1 CPU, 64 PIDs

See [SECURITY.md](./SECURITY.md) for the full threat model.

---

## Contributing

Spectre is MIT licensed and welcoming contributions.

- [Good first issues](https://github.com/spectre-dev/spectre/issues?q=label%3A%22good+first+issue%22)
- [Architecture docs](./docs/architecture.md)
- [Contributing guide](./CONTRIBUTING.md)

Please read [SECURITY.md](./SECURITY.md) before submitting any security-related PRs.

---

## Roadmap

- [ ] Semgrep custom rule authoring in the UI
- [ ] GitHub Actions integration (run Spectre in CI)
- [ ] Support for Podman + Lima (Docker-free sandboxing)
- [ ] JetBrains plugin
- [ ] Team policy enforcement (org-level security rules)
- [ ] SBOM generation on deploy

---

## License

MIT © Spectre contributors
