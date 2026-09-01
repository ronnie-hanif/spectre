# Contributing to Spectre

Thanks for your interest in contributing. Spectre is MIT licensed and welcoming to contributors of all experience levels.

## Before you start

Read [SECURITY.md](./SECURITY.md). Security is the core of this project — every contribution should be evaluated through that lens.

## Setup

```bash
# Prerequisites: Node 20+, pnpm 9+, Docker

git clone https://github.com/spectre-dev/spectre
cd spectre
pnpm install

# Build the sandbox image (required for integration tests)
pnpm sandbox:build

# Run tests
pnpm test

# Run a single package
pnpm --filter @spectre-agent/scanner test
```

## Project structure

```
packages/
  cli/          # spectre start / stop / status / report
  sandbox/      # Dockerfile + spawn orchestrator
  scanner/      # Semgrep daemon, secret detector, OWASP rules
  agent/        # Unix socket server (runs inside container)
  host-proxy/   # LLM API proxy (host only, has network access)
  shared/       # Shared types and IPC protocol
apps/
  vscode-extension/
  web-dashboard/
```

## What to work on

Good first issues are labeled [`good first issue`](https://github.com/spectre-dev/spectre/issues?q=label%3A%22good+first+issue%22).

High-impact areas:
- **New scanner rules** — adding Semgrep rules for new vulnerability patterns (`packages/scanner/rules/`)
- **Secret pattern coverage** — adding patterns for new API key formats (`packages/scanner/src/daemon.ts`)
- **VS Code extension UX** — improving how findings are surfaced inline
- **Pre-deploy gate checks** — adding new checks to the deploy gate
- **Documentation** — architecture docs, user guides, examples

## Adding a scanner rule

Rules live in `packages/scanner/rules/`. Each rule is a Semgrep YAML file.

```yaml
# packages/scanner/rules/my-new-rule.yaml
rules:
  - id: spectre.my-new-rule
    patterns:
      - pattern: |
          eval($X)
    message: >
      eval() executes arbitrary code. If $X contains user input, this is
      a critical remote code execution vulnerability.
    languages: [javascript, typescript]
    severity: ERROR
    metadata:
      cwe: CWE-95
      owasp: A03:2021
      fix: "Remove eval() and replace with a safe alternative"
```

Write a test alongside the rule in `packages/scanner/rules/__tests__/`.

## Pull request checklist

- [ ] Tests pass (`pnpm test`)
- [ ] Types check (`pnpm typecheck`)
- [ ] Lint passes (`pnpm lint`)
- [ ] New scanner rules include test cases
- [ ] Security-sensitive changes include a threat model note in the PR description
- [ ] No secrets in committed files (CI enforces this, but double-check)

## Commit style

We use [Conventional Commits](https://conventionalcommits.org):

```
feat(scanner): add rule for prototype pollution
fix(sandbox): correct seccomp policy for arm64
docs: update architecture diagram
```

## Release process

Packages publish to npm under **`@spectre-agent`**. User install:

```bash
npm install -g @spectre-agent/cli
```

Releases are managed with [Changesets](https://github.com/changesets/changesets). If your PR changes user-facing behavior, add a changeset:

```bash
pnpm changeset
```

Maintainers, after merging version bumps:

```bash
pnpm build
pnpm changeset publish   # npm login + @spectre-agent org access required
```

## Code of conduct

Be kind. This project exists to make security accessible, not to gatekeep it.
