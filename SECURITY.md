# Security policy

## Threat model

Spectre is designed around one core assumption: **the AI agent and the code it
generates are untrusted inputs.** Every `write` / `edit` is scanned before it
lands. Critical findings block the tool; the model must fix its own code.

v0.1 runs on the host with permission prompts (Cautious / Balanced / Autopilot).
A full Docker / microVM sandbox is **deferred** (see SPEC §4 / §10).

### What Spectre protects against

| Threat | Mitigation |
|---|---|
| Agent writes vulnerable code (SQLi, XSS, `eval`, missing auth, …) | Semgrep rules on every write/edit; critical findings block |
| Agent hardcodes secrets | Secret detector (regex + entropy) on write/edit and `spectre scan` |
| Agent escapes the project tree | Path jail on read/write/edit/grep/scan |
| Destructive / push / publish shell | Bash risk policy — ask even on Autopilot |
| Insecure commits | `spectre init` pre-commit hook runs `spectre scan --staged` |
| PR introduces vulns | PR bot workflow (when CLI + Action are wired) |

### What Spectre does NOT protect against (v0.1)

- A compromised host or malicious local user
- Network exfiltration by allowed `bash` commands the user approved
- Vulns outside the Semgrep/secret rule packs
- AI models that generate intentionally malicious code (Spectre scans output; it cannot predict intent)
- Full container isolation (deferred)

## Scanner availability

The write gate **fails closed** when Semgrep cannot run. Install Semgrep before
using Spectre as a coding agent:

```bash
# macOS
brew install semgrep

# pip
pip install semgrep
```

Without Semgrep, writes and edits are blocked with a clear error — Spectre will
not silently allow insecure writes.

## Verifying the scanner

```sh
sh packages/scanner/eval/run-eval.sh
```

Expected: **18/18** vulnerable fixtures caught, **0** false positives on the
clean corpus.

## Reporting a vulnerability

**Please do not open public GitHub issues for security vulnerabilities.**

Email: security@spectre.dev

Include:
- Description of the vulnerability
- Steps to reproduce
- Potential impact
- Any suggested mitigations

We will acknowledge within 48 hours and aim to issue a fix within 14 days for
critical issues.

We follow coordinated disclosure — please give us 90 days before public
disclosure.

## Scope

In scope:
- Write-gate bypasses (writes landing without a scan when Semgrep is available)
- Fail-open behavior when the scanner is unhealthy
- Secret leakage from the scanner or auth store (`~/.config/spectre/`)
- Path-jail escapes
- Dependency vulnerabilities in Spectre itself

Out of scope (v0.1):
- Container escape / seccomp (sandbox not shipping)
- Hosted multi-tenant SaaS concerns
