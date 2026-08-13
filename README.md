# Spectre

**The security layer for AI-written code.** It scans every change for
vulnerabilities and blocks insecure code before it ships.

You're generating code with an AI agent (Claude Code, OpenCode, Cursor) faster
than you can audit it. Spectre watches for the classics — SQL injection,
hardcoded secrets, missing auth checks, IDOR — and stops them at the commit,
in the PR, or mid-session, **without crying wolf**.

**Verified on every commit:** 18/18 vulnerable fixtures caught, **0 false
positives** across an 11-file clean corpus. Run the proof yourself:

```sh
sh packages/scanner/eval/run-eval.sh
```

> **Status (pre-release):** the scanner engine, CLI (`scan`/`watch`/`init`/`guard`),
> the MCP server, and the OpenCode plugin are built and verified at the protocol
> level (JSON-RPC handshake, config wiring, write interception) — day-one live
> sessions are what dogfooding is for. The PR bot is the remaining v0.1 gate.

---

## What it does

| Layer | What happens |
|---|---|
| **Real-time scanner** | `spectre watch` runs a live session: scans your workspace, then rescans every file as it's written (by you or your AI agent) and streams only new findings. `spectre scan` does the same on demand for CI/hooks. |
| **Secret detection** | Pre-commit hook (installed by `spectre init`) scans staged files for API keys, tokens, and high-entropy strings, and blocks the commit. |
| **Project policy** | `.spectrerules` lets each repo set its block threshold (`critical`/`warning`/`info`), suppress specific rules, and ban/require packages. Committed to git so the team shares it. |
| **PR bot** (in progress) | GitHub Action that scans changed files on each PR and posts inline review comments. Scaffolding ships with `spectre init`; the verified inline-comment path is the final v0.1 gate. |

Spectre never calls an LLM, never runs your code, and needs no Docker. The
agent you already use writes the code — Spectre proves it's safe.

---

## Install (from source — npm publish pending)

```bash
git clone https://github.com/vercel-it/spectre.git && cd spectre
brew install semgrep          # the only external dependency
pnpm install && pnpm --filter @spectre/shared --filter @spectre/rules \
               --filter @spectre/scanner --filter @spectre/cli build
cd packages/cli && pnpm link --global
```

Requirements: Node ≥ 20, pnpm 9, [Semgrep](https://semgrep.dev).

## Use

```bash
cd your-project
spectre init              # scaffolds .spectrerules + git pre-commit hook + PR workflow (idempotent)
spectre guard opencode    # launch OpenCode under Spectre supervision (also: claude)
spectre watch             # or: passive live session — streams findings as code is written
```

`guard` registers Spectre with the agent (OpenCode plugin + MCP, or Claude
Code MCP settings), then hands you the agent. Every write is scanned
in-session; critical findings **block the write tool** so the agent fixes its
own code before it lands. `watch` is the agent-agnostic alternative: leave it
in a terminal tab while coding by hand or with any other tool. Every
`git commit` scans staged files and blocks on critical findings. To scan
manually:

```sh
spectre scan src/                 # file or directory
spectre scan --staged             # staged files only (what the hook runs)
spectre scan --block-on warning   # stricter threshold than .spectrerules
```

Findings look like:

```
  critical  src/api/users.ts:42  User input is interpolated directly into a SQL query…
            → Use parameterized queries
  warning   src/api/login.ts:17  POST endpoint "/login" has no rate limiting…
            → npm install express-rate-limit — then apply…

  1 critical · 1 warning
  ✗ spectre: blocked — findings at/above "critical" severity
```

---

## What's scanned for

19 rules, all locked behind the eval corpus (a rule ships only if it catches
its vulnerable fixture **and** produces zero findings on clean code):

| Rule pack | Catches |
|---|---|
| `injection` | SQL injection via template literals · `eval()` / `new Function` · command injection |
| `auth` | plaintext password comparison · JWT signed without expiry · MD5/SHA1 password hashing |
| `xss` | `innerHTML` assigned dynamic data (`DOMPurify.sanitize()` exempted) |
| `secrets` | hardcoded Anthropic & AWS keys (plus a 13-pattern + entropy detector for OpenAI, Stripe, GitHub, Slack, JWTs, private keys, DB URLs…) |
| `rls` | unscoped Drizzle/Prisma reads · IDOR via route params without ownership checks |
| `access-control` | auth POST routes without rate limiting (Express & Next.js) · login forms without CAPTCHA · balance read-modify-write races · Stripe charges without idempotency keys |

## Project policy — `.spectrerules`

```yaml
version: 1
blockOn: critical              # what fails the scan (critical | warning | info)
suppressRules: []              # e.g. [ "spectre.jwt-no-expiry" ]
bannedPackages: []
requiredPackages: []           # e.g. [ helmet, bcrypt ]
```

## The metric that matters

Not stars, not feature count — **false-positive rate**. A security tool that
cries wolf gets uninstalled in a day. The eval harness asserts recall and
precision on every change:

- `packages/scanner/eval/fixtures/vuln/` — every vulnerable fixture declares
  the rule IDs it must trigger (`// EXPECT: …`)
- `packages/scanner/eval/fixtures/clean/` — every clean file must yield **zero**
  findings

Rule authoring law: no recall fixture, no shipping. No precision, no shipping.

---

## Project layout

```
packages/
  scanner/       # the product: Semgrep rules + secret detector + scan engine
    rules/       # 19 YAML rules (6 packs, above)
    eval/        # the harness that proves recall + 0 false positives
  cli/           # spectre scan, watch, init, guard — nothing else
  rules/         # .spectrerules loader
  shared/        # shared types
  deploy-gate/   # pre-ship scorecard (compiles)
  mcp/           # scan/deploy-gate/rules as MCP tools for Claude Code (protocol-verified)
  opencode-plugin/  # write interception + security context for OpenCode (compiles)
  pr-bot/        # GitHub Action: security review on PRs (in progress)
future/          # deferred code (sandbox, agent-harness, model gateway) — kept, not shipped
```

## Roadmap

- [ ] Dogfood on real projects for two weeks; drive FP rate to ~0
- [ ] PR bot posts verified inline comments on a real PR
- [ ] Publish to npm (`npm install -g @spectre/cli`)
- [ ] Live-session verification of guard (OpenCode + Claude Code)

Not in v0.1, by design: hosted dashboard, paid tiers, JetBrains plugin, SBOM,
sandboxing, anything that calls an LLM.

## Contributing

Issues and PRs welcome. If you write a rule, it must come with a vulnerable
fixture it catches **and** pass the clean corpus — the eval enforces both.
See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

MIT © Spectre contributors
