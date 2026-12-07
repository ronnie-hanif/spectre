# Security policy

## Threat model (v0.1 host agent)

Spectre treats **model-generated writes as untrusted**. v0.1 runs on the host with deterministic gates — not a full Docker sandbox (that path is deferred under `future/`).

### What Spectre protects against today

| Threat | Mitigation |
|---|---|
| Vulnerable code written by the agent | Semgrep + secrets **write gate** on every write/edit; critical blocks |
| Writes outside the project | Path jail (`validate_pre`) |
| Product writes during research/plan | Phase gate |
| Accidental main/master edits | Branch protection unless `/allow-main` |
| Out-of-scope implement writes | `/scope` globs |
| Destructive / push / publish / `bash -c` | Bash policy (ask/deny even on Autopilot) |
| Claiming Done without evidence | `/finish` verify (scan + typecheck) |

### What Spectre does NOT fully protect against in v0.1

- Unrestricted host shell once a command is approved
- Malicious Semgrep rule packs (ship and review rules carefully)
- Model intent — Spectre scans output; it cannot predict malice
- Full network isolation (no container network-none in v0.1)

## Reporting a vulnerability

**Do not open public GitHub issues for security vulnerabilities.**

Email: security@spectre.dev

Include description, reproduction, impact, and suggested mitigations.

We acknowledge within 48 hours and aim to fix criticals within 14 days. Coordinated disclosure: 90 days before public disclosure.

## Scope

In scope: write-gate bypasses, path-jail escapes, secret leakage from Spectre itself, auth bypasses in Spectre services, dependency vulns in Spectre packages.

Out of scope: Semgrep engine bugs (upstream), social engineering, pure DoS via resource exhaustion.
