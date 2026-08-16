# Contributing to Spectre

Thanks for your interest in contributing. Spectre is MIT licensed.

## Before you start

Read [SPEC.md](./SPEC.md) and [FOCUS.md](./FOCUS.md) — Spectre is an
**open-source coding agent with a security write gate**, not a Docker sandbox
product. Read [SECURITY.md](./SECURITY.md) for how to report vulnerabilities.

## Setup

```bash
# Prerequisites: Node 20+, pnpm 9+, Semgrep (required for the write gate)

git clone https://github.com/vercel-it/spectre
cd spectre
pnpm install

# Build the packages you need
pnpm --filter @spectre/shared --filter @spectre/rules \
     --filter @spectre/scanner --filter @spectre/providers \
     --filter @spectre/agent --filter @spectre/cli build

# Link the CLI
cd packages/cli && pnpm link --global

# Run tests
pnpm test

# Scanner eval (must stay green: 18/18 vuln, 0 FP)
sh packages/scanner/eval/run-eval.sh
```

## Project structure

```
packages/
  agent/            # Interactive chat loop, harness, tools, write gate
  providers/        # Anthropic / OpenAI / OpenAI-compatible + auth
  scanner/          # Semgrep rules + secret detector + eval
  cli/              # spectre (chat) + scan / watch / init / guard / auth
  rules/            # .spectrerules loader
  mcp/              # Secondary: Claude Code MCP tools
  opencode-plugin/  # Secondary: OpenCode write interception
  pr-bot/           # GitHub Action PR review workflow
  deploy-gate/      # Pre-ship scorecard (MCP / plugin)
  shared/           # Shared types
future/             # Deferred (sandbox, arena, …) — do not expand for v0.1
```

## What to work on

v0.1 priority (see SPEC §9):

1. Write-gate reliability (fail closed; eval green)
2. Dogfood the agent on real projects
3. PR bot posts a real inline comment
4. npm publish

Avoid expanding deferred `future/` packages or secondary polish until the
definition of done is met.

## Rule authoring law

A Semgrep rule ships only if:

- It has a recall fixture under `packages/scanner/eval/fixtures/vuln/`
- It keeps **0 findings** on the clean corpus

```sh
sh packages/scanner/eval/run-eval.sh
```

## Pull requests

- Keep PRs focused; prefer product-intent fixes over drive-by refactors
- Add or update tests for write-gate / scanner behavior
- Do not mark SPEC DoD items done without evidence

## License

MIT © Spectre contributors
