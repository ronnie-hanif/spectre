```
███████╗██████╗ ███████╗ ██████╗████████╗██████╗ ███████╗
██╔════╝██╔══██╗██╔════╝██╔════╝╚══██╔══╝██╔══██╗██╔════╝
███████╗██████╔╝█████╗  ██║        ██║   ██████╔╝█████╗  
╚════██║██╔═══╝ ██╔══╝  ██║        ██║   ██╔══██╗██╔══╝  
███████║██║     ███████╗╚██████╗   ██║   ██║  ██║███████╗
╚══════╝╚═╝     ╚══════╝ ╚═════╝   ╚═╝   ╚═╝  ╚═╝╚══════╝
```

# Spectre

**Open-source coding agent with security built in.** Run `spectre`, talk to it
like Claude Code, and insecure writes are blocked before they land.

```bash
cd your-project
spectre
```

Pick a permission preset (Cautious / Balanced / Autopilot), connect a model,
and chat. Every `write` / `edit` is scanned for SQL injection, secrets, missing
auth, IDOR, XSS, and more — critical findings **block the tool** and the agent
must fix its own code.

**Scanner proof:** 18/18 vulnerable fixtures caught, **0 false positives**
across an 11-file clean corpus:

```sh
sh packages/scanner/eval/run-eval.sh
```

> **Status (v0.2.0):** agent chat, harness, write gate, verify-first
> controls, CCR, and terminal UI. Plugin path (`guard`, MCP,
> OpenCode) remains supported. The write gate fails closed: if the
> scanner cannot run, writes are blocked — never silently passed.

---

## What it does

| Layer | What happens |
|---|---|
| **Coding agent** | Bare `spectre` opens interactive chat with tools (`read`/`write`/`edit`/`bash`/`grep`/`glob`/`scan`/`retrieve`). |
| **Harness** | Research → Plan → Annotate → Implement (`/research` `/plan` `/approve` `/implement` `/finish`). Product writes blocked until the plan is approved. |
| **Write gate** | Every write/edit is Semgrep + secret scanned; critical findings block the change. |
| **Validate pre** | Fail-closed before writes: path jail → phase → main/master → workflow scope. |
| **Verify gate** | `/finish` runs deterministic `scan` + typecheck; Done requires **VERIFY PASS**. |
| **Bash policy** | Safe allow-list; still asks on push / publish / destructive / network / `bash -c` (even Autopilot). |
| **CCR** | Large tool outputs are compressed into model context; originals cached under `.spectre/runs/`; `retrieve` fetches by `cache_id`. |
| **Ledger** | Each session writes `.spectre/runs/<runId>/` (`workflow_id`, `policy_version`, `decisions.jsonl`). |
| **Multi-model** | Anthropic, OpenAI, and OpenAI-compatible (Vercel AI Gateway, Ollama, proxies). `/connect` + `/models`. |
| **Permissions** | Startup preset: Cautious / Balanced / Autopilot (`allow` / `ask` / `deny`). |
| **Terminal UI** | Teal brand palette, status dots, box-drawn prompts, structured banner/help — readable on light and dark terminals. |
| **Cost** | Session token + estimated USD via `/cost`. |
| **Plugin path** | Still: `spectre guard opencode\|claude`, MCP server, OpenCode plugin. |
| **PR bot** | GitHub Action security review (in progress). |

Spectre calls your chosen model provider. It does not train on your code. The
moat is the write gate — not another chat UI.

---

## Install

Requirements: Node ≥ 20 and [Semgrep](https://semgrep.dev) — the write gate
runs on it. Spectre checks for Semgrep at startup and, if it's missing,
prints install instructions and exits rather than running unscanned.

```bash
# 1. Semgrep (the security gate)
brew install semgrep            # macOS
# pipx install semgrep          # Linux / Windows

# 2. Spectre
npm install -g @spectre-agent/cli

# 3. Run it in your project
cd your-project && spectre
```

From source:

```bash
git clone https://github.com/ronnie-hanif/spectre.git && cd spectre
brew install semgrep          # required for the write gate + scan
pnpm install && pnpm --filter @spectre-agent/shared --filter @spectre-agent/rules \
               --filter @spectre-agent/scanner --filter @spectre-agent/providers \
               --filter @spectre-agent/agent --filter @spectre-agent/cli build
cd packages/cli && pnpm link --global
```

## Use

```bash
cd your-project
spectre                 # interactive agent (permission preset → chat)
spectre --preset balanced --model gpt-4o
```

In-session slash commands:

```
/research [topic]   → deep-read, write docs/specs/.../research.md
/plan               → write plan.md (annotate in your editor, re-run /plan)
/approve            → lock the plan (still no code)
/implement | /go    → execute; mark todos done
/finish             → verify gate (scan + typecheck); Done requires PASS
/harness            → show phase / workflow / policy
/chat               → freeform mode (skip harness phase gates)
/workflow [id]      → show or set workflow_id
/scope <glob…>      → limit implement writes (/scope clear)
/allow-main         → permit product writes on main/master
/runs               → list recent .spectre/runs/
/skills /skill <n>  → list / activate skills (incl. shared .agents/skills)
/connect /models /cost /permissions /status /help /exit
```

Sessions persist per turn under `.spectre/sessions/` — pick up where you
left off with `spectre --continue`, or `spectre --resume <id>` for a specific
session. A session that ended mid-turn is flagged on resume; the interrupted
turn is never re-run automatically.

Project conventions: Spectre reads `AGENTS.md` (root + nested, per-directory
scope) and shared skills from `.agents/skills/` — the same files other
agents use. Both sit below the security gates: they guide style and
workflow, never override them.

### Terminal design

Launch banner defaults to **ANSI Shadow** (Option A); narrower terminals
auto-fall back to Slant (≥48 cols) or Small (&lt;48 cols).

```
███████╗██████╗ ███████╗ ██████╗████████╗██████╗ ███████╗
██╔════╝██╔══██╗██╔════╝██╔════╝╚══██╔══╝██╔══██╗██╔════╝
███████╗██████╔╝█████╗  ██║        ██║   ██████╔╝█████╗
…
  security-first coding agent   v0.1.0

  ● rules verified  18/18 caught · 0 false positives
  ● write gate      scans every write / edit
  ● harness ready   research → plan → implement → finish
```

Palette (`packages/agent/src/ui/theme.ts`): brand `#1D9E75` / bright `#5DCAA5`,
muted `#888780`, dim `#5F5E5A`, error `#E24B4A`.

| Element | Pattern |
|---|---|
| **Wordmark** | ANSI Shadow (default) · Slant · Small — `logoFor()` / `printLogo(style)` |
| **Status dots** | `●` ok / warn / error / active · `·` idle |
| **Prompts** | `you ›` · `spectre ›` |
| **Tools** | `▸ tool detail` · CCR notes as `⎿ …` |
| **Permissions** | Box-drawn ask panel (`┌ │ └`) with risk labels |
| **Help / status** | Section headers + aligned key/value rows |

Power tools (unchanged):

```sh
spectre scan src/
spectre watch
spectre init
spectre guard opencode   # secondary: supervise an external agent
spectre auth             # list stored provider credentials
```

---

## Providers & auth

OpenCode-style local credentials (encrypted under `~/.config/spectre/auth.json`):

| Provider | How |
|---|---|
| Anthropic | `/connect` → API key, or `ANTHROPIC_API_KEY` |
| OpenAI | `/connect` → API key, or `OPENAI_API_KEY` |
| OpenAI-compatible | base URL + optional key (`SPECTRE_BASE_URL` / `SPECTRE_API_KEY`) — Gateway, Ollama, proxies |

---

## What's scanned for

19 rules, locked behind the eval corpus:

| Rule pack | Catches |
|---|---|
| `injection` | SQL injection · `eval()` / `new Function` · command injection |
| `auth` | plaintext password compare · JWT without expiry · MD5/SHA1 hashing |
| `xss` | `innerHTML` with dynamic data |
| `secrets` | Anthropic/AWS keys + entropy detector (OpenAI, Stripe, GitHub, …) |
| `rls` | unscoped Drizzle/Prisma reads · IDOR |
| `access-control` | missing rate limits · CAPTCHA gaps · races · Stripe without idempotency |

---

## Project layout

```
packages/
  agent/         # chat loop, harness, CCR, ledger, tools, permissions, write gate
    ui/          # terminal theme + logo/banner/prompts/help
    skills/      # spectre-research | plan | implement | finish | orchestrator
  providers/     # Anthropic + OpenAI + OpenAI-compatible + auth store
  scanner/       # Semgrep rules + secret detector + eval harness
  cli/           # spectre (chat) + scan/watch/init/guard/auth
  rules/         # .spectrerules loader
  shared/        # types
  mcp/           # secondary: Claude Code MCP
  opencode-plugin/
  pr-bot/        # GitHub Action (in progress)
  deploy-gate/
future/          # deferred (sandbox, arena, …)
```

## Roadmap

- [x] Agent chat + tools + permission presets + write gate
- [x] Harness: Research → Plan → Annotate → Implement (phase-gated writes)
- [x] Verify gate, bash policy, path jail
- [x] validate_pre + decision ledger (`workflow_id` / `policy_version`)
- [x] Native CCR tool-output compression + `retrieve`
- [x] Terminal UI design system (theme, status dots, prompts)
- [ ] Dogfood on real projects; drive FP rate to ~0
- [ ] PR bot posts verified inline comments
- [x] Publish to npm (@spectre-agent/*)
- [x] 0.3.0 fx foundations: lazy CLI + startup budget in CI, batched verify,
      AGENTS.md, shared .agents/skills, resumable sessions, Haunt M1 dry-run
- [ ] Streaming token UI polish
- [ ] Optional: oracle/grill-me style skills (Atelier-inspired expansions)

## License

MIT © Spectre contributors
