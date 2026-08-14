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

**Scanner proof (unchanged):** 18/18 vulnerable fixtures caught, **0 false
positives** across an 11-file clean corpus:

```sh
sh packages/scanner/eval/run-eval.sh
```

> **Status (pre-release):** agent chat loop + multi-provider auth + write gate
> are landing now. Plugin path (`guard`, MCP, OpenCode) remains supported.

---

## What it does

| Layer | What happens |
|---|---|
| **Coding agent** | Bare `spectre` opens an interactive chat with tools (read/write/edit/bash/grep/glob). |
| **Harness** | Research → Plan → Annotate → Implement (`/research` `/plan` `/approve` `/implement` `/finish`). Product writes blocked until the plan is approved. |
| **Write gate** | Every write/edit is Semgrep + secret scanned; critical findings block the change. |
| **Multi-model** | Anthropic, OpenAI, and OpenAI-compatible (Vercel AI Gateway, Ollama, proxies). `/connect` + `/models`. |
| **Permissions** | Startup preset: Cautious / Balanced / Autopilot (`allow` / `ask` / `deny`). |
| **Cost** | Session token + estimated USD via `/cost`. |
| **Plugin path** | Still: `spectre guard opencode\|claude`, MCP server, OpenCode plugin. |
| **PR bot** | GitHub Action security review (in progress). |

Spectre calls your chosen model provider. It does not train on your code. The
moat is the write gate — not another chat UI.

---

## Install (from source — npm publish pending)

```bash
git clone https://github.com/vercel-it/spectre.git && cd spectre
brew install semgrep          # required for the write gate + scan
pnpm install && pnpm --filter @spectre/shared --filter @spectre/rules \
               --filter @spectre/scanner --filter @spectre/providers \
               --filter @spectre/agent --filter @spectre/cli build
cd packages/cli && pnpm link --global
```

Requirements: Node ≥ 20, pnpm 9, [Semgrep](https://semgrep.dev).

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
/implement          → execute; mark todos done
/finish             → validate + security checklist
/connect /models /cost /permissions /help /exit
```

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
  agent/         # chat loop, harness skills, tools, permissions, write gate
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
- [ ] Dogfood on real projects; drive FP rate to ~0
- [ ] PR bot posts verified inline comments
- [ ] Publish to npm
- [ ] Streaming token UI polish
- [ ] Optional: oracle/grill-me style skills (Atelier-inspired expansions)

## License

MIT © Spectre contributors
