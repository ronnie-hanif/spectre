# Contributing to Spectre

Thanks for contributing. Spectre is MIT licensed.

## Before you start

Read [SECURITY.md](./SECURITY.md) and [SPEC.md](./SPEC.md). The write gate and scanner eval bar are non-negotiable.

## Setup

```bash
# Node 20+, pnpm 9+, Semgrep on PATH for scanner tests

git clone https://github.com/ronnie-hanif/spectre
cd spectre
pnpm install
pnpm build
pnpm test
pnpm --filter @spectre-agent/scanner test
sh packages/scanner/eval/run-eval.sh   # must stay 18/18 vuln, 0 FP
```

## Project structure (v0.1 host agent)

```
packages/
  agent/       # interactive coding agent (chat, tools, harness, skills)
  providers/   # Anthropic / OpenAI / OpenAI-compatible
  scanner/     # Semgrep rules + secrets (write gate)
  cli/         # spectre chat / scan / watch / init / guard / auth
  mcp/         # MCP tools for other agents
  opencode-plugin/
  pr-bot/      # GitHub Action review
  rules/       # .spectrerules loader
  deploy-gate/
  shared/      # types + SECURITY_DEFAULTS
```

Docker sandbox packages under `future/` are **deferred** — do not treat them as required for local contrib.

## Adding a scanner rule

Rules live in `packages/scanner/rules/`. Add a vuln + clean fixture under `packages/scanner/eval/fixtures/` and keep:

```
sh packages/scanner/eval/run-eval.sh
# PASS: 18/18 vuln (or N/N after intentional corpus growth), 0 false positives
```

## Pull request checklist

- [ ] `pnpm test` and package typecheck pass
- [ ] New scanner rules include fixtures; eval stays green
- [ ] No secrets in commits
- [ ] Do not restate runtime gates in new AGENTS/skill prose — encode them as tests

## Commits

[Conventional Commits](https://conventionalcommits.org). User-facing changes: `pnpm changeset`.
