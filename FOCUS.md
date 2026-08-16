# Spectre — focused scope (open source, security-first coding agent)

## The one sentence
Spectre is an open-source coding agent with security built in. You run
`spectre`, talk to it like any other agent, and insecure writes are blocked
before they land.

## What changed
Spectre is no longer "a plugin that watches another agent." It **is** the
agent — a Claude Code–class competitor that is open source and security-first.
The scanner remains the moat: every write/edit is gated. The MCP server,
OpenCode plugin, and `spectre guard` stay as a secondary path for people who
already live in Claude Code / OpenCode.

## Verified working (scanner — still the proof)
```
sh packages/scanner/eval/run-eval.sh
```
**18/18 vulnerable fixtures caught, 0 false positives across 11 clean files**
(19 rules). A rule ships only if it keeps that bar.

## IN — what ships
- `packages/agent`     — interactive coding agent (chat loop, tools, permissions)
- `packages/providers` — Anthropic + OpenAI + OpenAI-compatible (Gateway/Ollama/proxies)
- `packages/scanner`   — Semgrep rules + secret detection (write gate)
- `packages/scanner/eval` — recall + FP harness
- `packages/cli`       — bare `spectre` opens chat; also `scan` / `watch` / `init` / `guard` / `auth`
- `packages/mcp`       — secondary: MCP tools for Claude Code
- `packages/opencode-plugin` — secondary: write interception in OpenCode
- `packages/pr-bot`    — GitHub Action PR review
- `packages/rules`     — `.spectrerules` loader
- `packages/deploy-gate` — pre-ship scorecard
- `packages/shared`    — types

## Product decisions (locked)
| Decision | Choice |
|---|---|
| Entry | Bare `spectre` → interactive chat |
| Harness | Research → Plan → Annotate → Implement (Atelier / Boris Tane style) |
| Models | Multi-provider: Anthropic, OpenAI, OpenAI-compatible |
| Auth | OpenCode-style `/connect` + env keys; encrypted local store |
| Permissions | Startup picker: Cautious / Balanced / Autopilot (`allow`/`ask`/`deny`) |
| Security | Scanner gates every write/edit; critical blocks + model must fix |
| Phase gate | During research/plan, only `docs/specs/**` writes allowed |
| Validate pre | Fail-closed path jail + phase + main/master + workflow scope |
| Ledger | `.spectre/runs/<runId>/` decisions.jsonl + manifest (`workflow_id`, `policy_version`) |
| CCR | Compress large tool outputs into context; `retrieve` fetches originals |
| Plugins | Keep MCP + OpenCode plugin + `guard` |

## DEFERRED
- Full Docker sandbox (run on host first; permissions are the v1 control)
- Gemini / Copilot OAuth / full model catalog
- Full Atelier skill catalog (oracle/grill-me, multi-agent review) — start with RPI core
- Hosted dashboard, paid tiers
- `future/` packages stay parked unless pulled in deliberately

## Next, in order
1. ~~Agent chat + tools + permission presets + write gate~~
2. ~~Harness skills + phase gates (`/research` `/plan` `/approve` `/implement` `/finish`)~~
3. ~~Write gate fail-closed + vuln→block integration tests~~
4. ~~PR bot CLI contract (`--files` / `--format json` / `--output`)~~
5. Dogfood the harness on real projects; drive FP rate ~0
6. PR bot posts a verified inline comment on a real PR
7. Open source + npm publish + v0.1.0

## The metric that matters
**False-positive rate** on the write gate. A security agent that cries wolf
gets uninstalled in a day. Every rule must keep the clean corpus at 0 findings.
