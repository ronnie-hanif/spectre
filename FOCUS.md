# Spectre — focused scope (open source, tool-first)

## The one sentence
Spectre is the security layer for AI-written code. It scans every change for
vulnerabilities and blocks insecure code before it ships.

## What changed
We are no longer building a "harness that wraps an AI agent." That framing
forced an LLM proxy, six providers, OAuth, a gateway, model routing, and a
Docker sandbox into the core — none of which are needed for the actual job.

Spectre plugs into the agent you already use (Claude Code, OpenCode, Cursor)
and does the one thing those tools don't: prove the generated code is safe.

## Verified working (run the eval yourself)
```
sh packages/scanner/eval/run-eval.sh
```
As of this cut: **18/18 vulnerable fixtures caught, 0 false positives across 11
clean files** (19 rules). The eval is an expectation matrix: every fixture in
`packages/scanner/eval/fixtures/vuln/` declares the rule IDs it must trigger;
every file in `fixtures/clean/` must produce zero findings. The original rules
caught 0/7 — invalid Semgrep syntax. They are now corrected and locked behind
the eval.

## IN — the focused tool (what ships first)
- `packages/scanner`   — Semgrep rules + secret detection. THE PRODUCT.
- `packages/scanner/eval` — the harness that proves rules work. Run on every change.
- `packages/cli`       — minimal: `spectre scan`, `spectre init`. Nothing else.
- `packages/mcp`        — exposes scan/report as MCP tools for Claude Code.
- `packages/opencode-plugin` — intercepts writes in OpenCode, blocks insecure ones.
- `packages/pr-bot`     — GitHub Action: security review on PRs. The real wedge.
- `packages/rules`      — .spectrerules loader.
- `packages/deploy-gate`— pre-ship scorecard.
- `packages/shared`     — types.

## DEFERRED — not in the first open-source release
Move these to a `future/` branch. They are not wrong, just premature:
- `packages/sandbox`        — Claude Code already does microVM isolation better.
- `packages/host-proxy`     — only needed if Spectre itself calls an LLM. It doesn't.
- `packages/arena`          — model comparison. Cool, irrelevant to the core job.
- `packages/map`            — security map visualization. Nice-to-have.
- `packages/memory`         — session memory. Premature.
- `packages/plan`, `diff`   — agent-loop UX. Only matters if Spectre drives the agent.
- `packages/tui`            — keypress engine. Built for flows that don't exist yet.
- Vercel Gateway, providers, OAuth, model router — all part of the abandoned
  "Spectre is an agent" framing. Keep the code; don't ship it in v1.

## Why this cut
The panel was right: ~8,000 lines, never run, no moat, customer undefined.
The fix is not more features. It is a tool you would actually use:
1. It runs. (done — eval passes)
2. It catches real bugs. (done — 7/7)
3. It doesn't cry wolf. (done — 0 false positives)
4. It fits your existing workflow. (MCP + OpenCode plugin + PR bot)

## Next, in order
1. ~~`pnpm install && pnpm build` — make the TS compile (scanner + cli + mcp only).~~ DONE for shared+rules+scanner+cli (mcp pending).
2. ~~Wire `spectre scan` to call the verified rules and print findings.~~ DONE — 7 findings on vulnerable.ts, exit 1; 0 on safe.ts, exit 0.
3. ~~Add 20 more fixtures (more vuln classes + more clean code) and keep the
   eval green.~~ DONE — 18 vuln / 11 clean; rls + access-control rules
   verified, 3 unsound ones cut. Recall and false-positive rate are THE metrics now.
4. Use it on your own real projects for two weeks. Fix what annoys you.
5. Open source it. Ship the PR bot. See if anyone keeps it installed.

## The metric that matters
Not stars, not features. **False-positive rate.** A security tool that cries
wolf gets disabled in a day. Every rule added must keep `safe.ts` (and a
growing clean-code corpus) at 0 findings, or it doesn't ship.
