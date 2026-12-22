# Spectre — Product Spec (v0.1, open source, security-first coding agent)

> Working spec for local development. Source of truth for what v0.1 is and is
> not. If a change isn't in here, it isn't in v0.1.

---

## 1. One sentence

Spectre is an open-source coding agent with security built in. You run
`spectre`, talk to it like any other agent, and insecure writes are blocked
before they land.

## 2. Who it's for (v0.1)

Developers who want a Claude Code–class agent that is open source and will not
quietly ship SQL injection, hardcoded secrets, or missing auth. Primary user:
the founder dogfooding on real projects. v0.1 succeeds if turning Spectre off
feels unsafe.

## 3. The job to be done

"I want to open a terminal, run `spectre`, and build software by chatting —
with the same power as Claude Code — but every file write is scanned so I don't
ship classic vulnerabilities. I pick my model, my permissions, and I can see
cost. If I already use Claude Code or OpenCode, I can still plug Spectre in."

## 4. What v0.1 is NOT

- Not a hosted SaaS or paid tier.
- Not a full Docker/microVM sandbox (host execution + permission prompts for v1).
- Not a six-provider OAuth kitchen sink on day one (Anthropic + OpenAI +
  OpenAI-compatible only).
- Not a full Atelier skill catalog (oracle/grill-me, multi-agent review) — RPI
  core + security gates first.
- Not dropping the plugin path — MCP / OpenCode / `guard` remain secondary.

---

## 5. Scope

### IN (v0.1)
| Package | Role |
|---|---|
| `agent` | Chat loop, tools, permissions, session cost, slash commands |
| `providers` | Anthropic, OpenAI, OpenAI-compatible; auth store; model catalog + pricing |
| `scanner` | Semgrep + secrets — THE WRITE GATE |
| `scanner/eval` | Recall + FP harness (must stay green) |
| `cli` | Bare `spectre` → chat; `scan`, `watch`, `init`, `guard`, `auth` |
| `mcp` | Secondary integration for Claude Code |
| `opencode-plugin` | Secondary write interception for OpenCode |
| `pr-bot` | GitHub Action PR review |
| `rules` | `.spectrerules` loader |
| `deploy-gate` | Pre-ship scorecard |
| `shared` | Shared types |

### DEFERRED
`future/sandbox`, `future/host-proxy` (superseded by `providers`), `future/arena`,
`future/map`, `future/memory`, `future/plan`, `future/diff`, `future/tui` (pull
primitives only as needed), vscode-extension, Gemini/Copilot OAuth catalog.

---

## 6. Core behavior spec

### 6.1 Bare `spectre` (default)
- Opens an interactive coding chat in the current directory (or `[path]`).
- First run (or no saved preference): prompt **permission preset**:
  - **Cautious** — read/grep/glob `allow`; asks on all writes (write/edit/bash `ask`; low-risk docs may still `allow` via change-risk)
  - **Balanced** — read/grep/glob `allow`; write/edit **risk-based** (`low`/`medium` → `allow`, `high` → `ask`); safe bash allowlist `allow`, else `ask`
  - **Autopilot** — tools mostly `allow`; dangerous bash patterns (`rm -rf`, `git push --force`, `dd`, disk wipes) still `ask`
- If no provider credential: enter `/connect` flow before first completion.
- Streaming assistant text; tool calls shown; permission prompts when effect is `ask`.
- Slash commands: `/research`, `/plan`, `/approve`, `/implement`, `/finish`, `/harness`,
  `/workflow`, `/scope`, `/allow-main`, `/runs`,
  `/chat`, `/connect`, `/models`, `/cost`, `/permissions`, `/help`, `/exit`.

### 6.1c Verify gate, bash policy, path jail (Vegvisir-inspired)

| Control | Behavior |
|---|---|
| **Path jail** | `read`/`write`/`edit`/`grep`/`scan` paths must stay inside the workspace; rejects `..`, abs escapes, symlink escapes |
| **Bash policy** | Allow-list for safe local cmds; always `ask` on dynamic-shell (`bash -c`), external-write (`git push`), destructive, registry publish, network/install — even on Autopilot; risk labels shown on approval |
| **Verify gate** | `/finish` runs deterministic `scan` + detected typecheck; Done report allowed only on **VERIFY PASS**; `/implement` must not claim final completion |


| Phase | Command | Allowed writes | Skill |
|---|---|---|---|
| research | `/research [topic]` | `docs/specs/**` only | spectre-research |
| plan | `/plan` | `docs/specs/**` only | spectre-plan |
| approved | `/approve` | none yet | — |
| implement | `/implement` / `/go` | product + specs | spectre-implement |
| finish | `/finish` | product + specs | spectre-finish |
| chat | `/chat` | freeform (still scanned) | orchestrator |

Artifacts: `docs/specs/YYYY-MM-DD-<slug>/{research,plan}.md`.
Human annotates `plan.md` in their editor; `/plan` revises until `/approve`.
Skills live in `packages/agent/skills/*/SKILL.md`.

### 6.2 Tools
| Tool | Behavior |
|---|---|
| `read` | Read file contents |
| `write` | Create/overwrite file — **always scanned**; critical findings block the write and return findings to the model |
| `edit` | Search/replace edit — **same write gate** on the resulting file |
| `bash` | Run shell command in project cwd (permission-gated) |
| `grep` | Ripgrep-style content search |
| `glob` | Find files by pattern |
| `scan` | Run Spectre scanner on a path (always allowed) |
| `retrieve` | Fetch full CCR-cached tool output by `cache_id` |

Permission effects: `allow` | `ask` | `deny`. On `ask`: once / always (session) / reject.

Large tool outputs may be **CCR-compressed** into the model context (originals under
`.spectre/runs/<runId>/tool-cache/`). Security / `VALIDATE_PRE` / path-jail messages are never compressed.

### 6.2.1 Validate pre + ledger
Before product writes: path jail → phase gate → protected branch (main/master) → workflow scope globs.
Every session writes a decision ledger to `.spectre/runs/<runId>/` (`manifest.json`, `decisions.jsonl`) with `workflow_id` + `policy_version`.

Slash extras: `/workflow`, `/scope`, `/allow-main`, `/runs`.

### 6.3 Providers & auth
- Day-one providers: **anthropic**, **openai**, **openai-compatible** (base URL + key; covers Vercel AI Gateway, Ollama with OpenAI shim, proxies).
- Auth: API key via `/connect` or env (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `SPECTRE_API_KEY` + `SPECTRE_BASE_URL` for compatible).
- Credentials stored encrypted under `~/.config/spectre/auth.json` (machine key).
- `/models` lists available models for connected providers; user can switch mid-session.
- Session tracks input/output tokens and **estimated USD cost**; `/cost` prints it.

### 6.4 `spectre scan` / `watch` / `init` / `guard`
Unchanged from prior tool-first spec:
- `scan` — on-demand / CI / hooks
- `watch` — advisory live scan
- `init` — `.spectrerules`, pre-commit hook, PR workflow
- `guard <opencode|claude>` — secondary: supervise an external agent

### 6.5 MCP + OpenCode plugin
Remain supported. Documented as “use Spectre’s scanner inside the agent you already run.”

### 6.6 PR bot
GitHub Action scans changed files and posts inline review comments. Still a v0.1 growth wedge.
- Workflow: `packages/pr-bot/spectre-review.yml` (scaffolded by `spectre init`).
- Builds Spectre from source (until npm publish); inside ronnie-hanif/spectre it
  self-hosts off the PR checkout. External repos need `SPECTRE_REPO_TOKEN`
  while this repo is private.
- Uses `spectre scan . --files <changed> --output scan-results.json` (CI flags
  added to the CLI for exactly this contract).
- Review: inline comments on diff lines, summary with score, REQUEST_CHANGES
  on any critical; findings outside diff hunks are listed in the summary
  (never silently dropped).

---

## 7. Rules (scanner)

19 rules, eval-locked: **18/18 vuln fixtures, 0 FP on 11 clean files.**
Rule authoring law unchanged: no recall fixture → no ship; any clean-corpus hit → no ship.

---

## 8. Metrics

1. **False-positive rate** on clean corpus and dogfood (primary).
2. **Recall** on claimed vuln classes (100% of fixtures).
3. Secondary: session usefulness (user keeps Spectre as daily driver).

---

## 9. Definition of done for v0.1

- [ ] `spectre` opens chat; permission preset picker works
- [ ] Anthropic + OpenAI + OpenAI-compatible completions with tools
- [ ] `/connect`, `/models`, `/cost` work
- [ ] write/edit gated by scanner (critical blocks)
- [ ] `scan` / `watch` / `init` / `guard` still work
- [ ] Eval still green (18/18, 0 FP)
- [ ] Dogfood on ≥1 real project
- [x] PR bot posts a real inline comment (verified on PR #6: 2 inline criticals, CHANGES_REQUESTED, check failed)
- [ ] Public repo + MIT + npm + v0.1.0 tag

---

## 10. Explicitly out of scope for v0.1

Pricing tiers, hosted dashboard, team policies, JetBrains plugin, SBOM,
full sandbox, Gemini/Copilot as first-class, plan→diff default UX. Revisit
after real daily use.
