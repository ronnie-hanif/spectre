# Security policy

## Threat model

Spectre is designed around one core assumption: **the AI agent and the code it generates are untrusted inputs.**

### What Spectre protects against

| Threat | Mitigation |
|---|---|
| Agent executes system commands | `--network none`, `--cap-drop ALL`, seccomp blocks `execve` |
| Agent exfiltrates source code | No network egress from container; host proxy logs all LLM calls |
| Agent writes credentials to disk | Secret scanner on every file write; pre-commit hook blocks staging |
| Vulnerable code reaches production | SAST + OWASP checks on write; pre-deploy gate blocks on critical findings |
| Dependency supply chain attack | Dependency audit on every `package.json` change; CVE check pre-deploy |
| Container escape via kernel exploit | Seccomp profile blocks `ptrace`, `mount`, `bpf`, namespace syscalls |
| Prompt injection via scanned file | Scanner runs in isolated process; findings are structured data, not re-prompted |

### What Spectre does NOT protect against

- Vulnerabilities in the host Docker daemon itself
- Physical access to the developer's machine
- Malicious code in the Spectre sandbox image (verify image digest)
- AI models that generate intentionally malicious code (Spectre scans output, it cannot predict intent)

## Verifying the sandbox image

Always verify the image digest before use:

```bash
docker pull ghcr.io/spectre-dev/spectre-sandbox:latest
docker image inspect ghcr.io/spectre-dev/spectre-sandbox:latest \
  --format='{{index .RepoDigests 0}}'
# Compare to the digest published in each release
```

## Reporting a vulnerability

**Please do not open public GitHub issues for security vulnerabilities.**

Email: security@spectre.dev

Include:
- Description of the vulnerability
- Steps to reproduce
- Potential impact
- Any suggested mitigations

We will acknowledge within 48 hours and aim to issue a fix within 14 days for critical issues.

We follow coordinated disclosure — please give us 90 days before public disclosure.

## Scope

In scope:
- Container escape vulnerabilities
- Sandbox policy bypasses (network, filesystem, syscall)
- Secret leakage from the scanner or host proxy
- Authentication bypasses in the host proxy
- Dependency vulnerabilities in Spectre itself

Out of scope:
- Vulnerabilities in Docker/containerd (report to those projects)
- Vulnerabilities in Semgrep (report to Semgrep)
- Social engineering attacks
- Denial of service via resource exhaustion
