```
███████╗██████╗ ███████╗ ██████╗████████╗██████╗ ███████╗
██╔════╝██╔══██╗██╔════╝██╔════╝╚══██╔══╝██╔══██╗██╔════╝
███████╗██████╔╝█████╗  ██║        ██║   ██████╔╝█████╗
╚════██║██╔═══╝ ██╔══╝  ██║        ██║   ██╔══██╗██╔══╝
███████║██║     ███████╗╚██████╗   ██║   ██║  ██║███████╗
╚══════╝╚═╝     ╚══════╝ ╚═════╝   ╚═╝   ╚═╝  ╚═╝╚══════╝
```

# Spectre

**Open-source coding agent with security built in.** Run `spectre`, talk to it like Claude Code, and insecure writes are blocked before they land.

> **Status: v0.4.2** — the latest release (29 December 2026). All ten `@spectre-agent/*` packages are published on npm at 0.4.2. Release notes are on [GitHub Releases](https://github.com/ronnie-hanif/spectre/releases).

```bash
cd your-project
spectre
```

Pick a permission preset (Cautious / Balanced / Autopilot), connect a model, and chat. Every `write` / `edit` is scanned for SQL injection, secrets, missing auth, IDOR, XSS, and more — critical findings **block the tool** and the agent must fix its own code.

**Scanner proof:** 18/18 vulnerable fixtures caught, **0 false positives** across an 11-file clean corpus:

```sh
sh packages/scanner/eval/run-eval.sh
```

## Key features

- **Coding agent** — bare `spectre` opens interactive chat with tools (`read` / `write` / `edit` / `bash` / `grep` / `glob` / `scan`).
- **Harness** — Research → Plan → Annotate → Implement (`/research` `/plan` `/approve` `/implement` `/finish`), with `plan.md` and `research.md` kept in the repo.
- **Write gate** — every write/edit is Semgrep + secret scanned; critical findings block the change.
- **Validate pre** — fail-closed before writes: path jail → phase → main/master → workflow scope.
- **Verify gate** — `/finish` runs deterministic `scan` + typecheck; Done requires **VERIFY PASS**.
- **Bash policy** — safe allow-list; still asks on push / publish / destructive / network / `bash -c` (even in Autopilot).
- **CCR** — large tool outputs are compressed into model context; originals cached under `.spectre/runs/`.
- **Ledger** — each session writes `.spectre/runs/<runId>/` (`workflow_id`, `policy_version`, `decisions.jsonl`, `cost.jsonl`), plus a global audit trail at `.spectre/audit.log`.
- **Sessions** — resumable sessions in `.spectre/sessions/` (`--continue` / `--resume <id>`); an interrupted turn is flagged as interrupted on resume.
- **Haunt** — read-only, adversarial security investigations. See [Haunt](#haunt) below.
- **PR bot** — GitHub Action security review (in progress).
- **Plugin path** — `guard`, MCP, and OpenCode remain supported.

> [!WARNING]
> The write gate fails closed: if the scanner cannot run, writes are blocked — never silently passed. Autopilot still asks before push, publish, destructive, or network actions.

## Install

**From npm (recommended):**

```bash
npm i -g @spectre-agent/cli
spectre
```

- CLI: [@spectre-agent/cli on npm](https://www.npmjs.com/package/@spectre-agent/cli) — `npm i -g @spectre-agent/cli`
- All published packages: [@spectre-agent on npm](https://www.npmjs.com/search?q=%40spectre-agent) — agent, cli, deploy-gate, mcp, opencode-plugin, pr-bot, providers, rules, scanner, and shared, all at 0.4.2. They are published from this repo with GitHub Actions trusted publishing (OIDC, no long-lived npm token; see `.github/workflows/release.yml`).

**Requirements:** Node.js 20+ and Semgrep — the write gate runs on it. Checks at startup; a missing Semgrep install is a fail-closed error.

```bash
brew install semgrep   # macOS
pipx install semgrep   # Linux / Windows
```

**From source:**

```bash
git clone https://github.com/ronnie-hanif/spectre.git && cd spectre
brew install semgrep   # required for the write gate
pnpm install
pnpm build
pnpm --filter @spectre-agent/cli start
# or, for development: pnpm --filter @spectre-agent/cli dev
```

Run the tests with `pnpm test` (Vitest). The root package is private; the workspace is `packages/*` with pnpm.

## Use

```bash
cd your-project
spectre                                    # interactive chat
spectre --preset balanced --model claude-sonnet-4-5
```

| Command | What it does |
|---|---|
| `/research` | Research the task and write `research.md`. |
| `/plan` | Write `plan.md` for the task. |
| `/approve` | Approve the plan (required before implementation). |
| `/implement` | Implement the approved plan. |
| `/finish` | Run verify (`scan` + typecheck); Done requires VERIFY PASS. |
| `/new` | Start a new session. |
| `/model` | Switch model. |
| `/preset` | Switch permission preset. |
| `/connect` | Connect a provider. |
| `/auth` | Show auth status. |
| `/status` | Show session status. |
| `/compact` | Compress conversation history. |
| `/help` | Show all commands. |

Sessions persist in `.spectre/sessions/` — resume with `--continue` or `--resume <id>`. Spectre uses `AGENTS.md` and `.agents/skills/` when present.

### Terminal design

The launch banner defaults to ANSI Shadow (Option A); narrower terminals auto-fall back to Slant (≥48 columns) or Small (<48 columns).

```
███████╗██████╗ ███████╗ ██████╗████████╗██████╗ ███████╗
██╔════╝██╔══██╗██╔════╝██╔════╝╚══██╔══╝██╔══██╗██╔════╝
███████╗██████╔╝█████╗  ██║        ██║   ██████╔╝█████╗
╚════██║██╔═══╝ ██╔══╝  ██║        ██║   ██╔══██╗██╔══╝
███████║██║     ███████╗╚██████╗   ██║   ██║  ██║███████╗
╚══════╝╚═╝     ╚══════╝ ╚═════╝   ╚═╝   ╚═╝  ╚═╝╚══════╝
```

security-first coding agent v0.4.2

Palette (`packages/agent/src/ui/theme.ts`): brand `#1D9E75` / bright `#5DCAA5`, muted `#888780`, dim `#5F5E5A`, error `#E24B4A`.

| Element | Pattern |
|---|---|
| Agent text | 2-space indent, brand color |
| Tool calls | dim `▸ tool args` |
| Approvals | bright `◈ approve? [y/n/edit]` |
| Errors | `#E24B4A`, `✗` prefix |
| Thinking | dim `…` |
| Diffs | green `+` / red `−` |

Power tools (unchanged): `spectre scan src/` · `spectre watch` · `spectre init` · `spectre guard` · `opencode` (secondary path).

## Providers and auth

Spectre calls your chosen model directly (no middleman) and uses OpenCode-style local credentials, encrypted under `~/.config/spectre/auth.json`:

| Provider | Connect via |
|---|---|
| Anthropic | `/connect` → API key, or `ANTHROPIC_API_KEY` |
| OpenAI | `/connect` → API key, or `OPENAI_API_KEY` |
| OpenAI-compatible | Base URL + optional key (`SPECTRE_BASE_URL` / `SPECTRE_API_KEY`) |

## Haunt

A **haunt** is a read-only security investigation of an existing codebase. It starts from deterministic scanner findings — Semgrep and secrets scanning produce the candidates, the model never replaces the scanner — then a read-only AI investigator checks each candidate with real evidence, and a second AI tries to prove each finding wrong before a human ever sees it. Only findings that survive that adversarial revalidation are reported.

```bash
spectre haunt --dry-run
spectre haunt --diff main
spectre haunt --max-candidates 50 --max-cost-usd 5 --max-duration-minutes 15
spectre haunt --fix-prompts
spectre haunt --resume <hauntId>
```

- **What it does:** investigates scanner candidates, revalidates them adversarially, and writes a report with severity, file/line, evidence, and suggested fix prompts (`--fix-prompts`). `--dry-run` lists candidates with zero model calls. `--diff <ref>` (default `main`) limits the run to changed code.
- **How it is run:** as the `spectre haunt` CLI command above, as the in-chat `haunt` tool, or as the MCP `haunt` tool. State lives under `.spectre/haunts/<hauntId>/` and a killed run can be resumed with `--resume <hauntId>`.
- **Safety model:** investigators are read-only — they get `read`, `grep`, `glob`, and `scan`, never `write`, `edit`, or `bash` — so a haunt run cannot modify the project. Fixes go through the normal write gate afterwards. Runs have hard caps (`--max-cost-usd`, default 10; `--max-candidates`, default 200; `--max-duration-minutes`, default 30; `--concurrency`, default 3) and stop when a cap is hit. Queue order is production code before tests.

See [HAUNT.md](HAUNT.md) for the full specification.

## What is scanned for

19 rules across the scanner (Semgrep + secrets):

- `sql-injection` · `xss` · `command-injection` · `path-traversal` · `ssrf` · `insecure-deserialization` · `xxe` · `ldap-injection` · `hardcoded-secret` · `weak-crypto` · `insecure-random` · `missing-auth` · `idor` · `open-redirect` · `csrf` · `prototype-pollution` · `log-injection` · `template-injection` · `regex-dos`

## Project layout

```
packages/
  agent/            # agent core: chat, harness, write gate, verify, Haunt (src/haunt/)
  cli/              # `spectre` CLI (@spectre-agent/cli)
  providers/        # model providers and auth
  scanner/          # Semgrep + secrets scanner and rules
  rules/            # 19 security rules
  shared/           # shared types and utilities
  mcp/              # MCP server (spectre-mcp)
  opencode-plugin/  # OpenCode plugin
  pr-bot/           # PR review bot (in progress)
  deploy-gate/      # deploy gate
future/             # deferred (sandbox, arena, …)
```

## Roadmap

- [x] Agent chat, harness, write gate, verify-first controls, CCR, Terminal UI
- [x] Publish to npm (`@spectre-agent/*`, all ten packages at 0.4.2)
- [x] 0.3.0 foundations: lazy CLI + startup budget in CI, batched verify, `AGENTS.md`, shared `.agents/skills`, resumable sessions, Haunt M1 dry-run
- [x] Haunt M2–M4: investigator, adversarial revalidator, report, `--diff`, `--fix-prompts`, chat and MCP tools, resume
- [ ] Dogfood on real projects (FP ≈ 0)
- [ ] PR bot posts verified inline comments
- [ ] Streaming token UI polish
- [ ] Optional: oracle / grill-me (external review mode)

Deferred, not shipped: full Docker sandbox, broad model catalog, Atelier multi-agent catalog, hosted dashboard — see [FOCUS.md](FOCUS.md) and [SPEC.md](SPEC.md).

## Docs

- [HAUNT.md](HAUNT.md) — Haunt specification
- [SECURITY.md](SECURITY.md) — security model and vulnerability reporting
- [SPEC.md](SPEC.md) — working specification
- [FOCUS.md](FOCUS.md) — locked facts and deferred items
- [GitHub Releases](https://github.com/ronnie-hanif/spectre/releases) — release notes for v0.4.2 and earlier tags (v0.4.1, v0.4.0, v0.3.0, v0.2.1)
