# Spectre — Product Spec (v0.1, open source, tool-first)

> Working spec for local development. This is the source of truth for what
> v0.1 is and is not. If a change isn't in here, it isn't in v0.1.

---

## 1. One sentence

Spectre is the security layer for AI-written code. It scans every change for
vulnerabilities and blocks insecure code before it ships.

## 2. Who it's for (v0.1)

**Primary user: me (the founder), then developers who use an AI coding agent
and don't want to ship insecure code.** Not enterprises, not a paid tier, not
"vibe coders" as a monetization target. v0.1 succeeds if *I* trust it enough to
run on my own real projects and would feel nervous turning it off.

## 3. The job to be done

"I'm generating code with an AI agent (Claude Code / OpenCode / Cursor). I can't
personally audit every line for SQL injection, hardcoded secrets, missing auth
checks. I want something that watches for those and stops me before they ship —
without crying wolf so often I turn it off."

## 4. What v0.1 is NOT

- Not an AI coding agent. Spectre never calls an LLM in v0.1.
- Not a sandbox. Claude Code already does microVM isolation better.
- Not a hosted service. Runs locally + as a GitHub Action.
- Not multi-provider / gateway / model-routing anything. That code is deferred
  to `future/` — it belonged to the abandoned "harness wraps an agent" framing.

---

## 5. Scope

### IN (v0.1)
| Package | Role | Status |
|---|---|---|
| `scanner` | Semgrep rules + secret detection. THE PRODUCT. | **compiles; scan engine extracted to `scan.ts`; eval green 7/7** |
| `scanner/eval` | Harness proving recall + false-positive rate | **green: 18 vuln / 11 clean fixtures, expectation-matrix eval** |
| `cli` | `spectre scan`, `spectre init`, `spectre watch`, `spectre guard` — nothing else | done — 4 commands, compile, verified |
| `mcp` | Exposes scan/report as MCP tools for Claude Code | **compiles; JSON-RPC verified (initialize + tools/list + spectre_scan)** |
| `opencode-plugin` | Intercepts writes in OpenCode, blocks insecure | **rewritten against @opencode-ai/plugin 1.18 API; compiles; live-session verification pending** |
| `pr-bot` | GitHub Action: security review on PRs. The wedge. | YAML only, needs the scan wired |
| `rules` | `.spectrerules` loader | **compiles; verified (suppress + blockOn honored by `scan`)** |
| `deploy-gate` | Pre-ship scorecard | **compiles; runtime unverified** |
| `shared` | Types | **compiles** |

### DEFERRED (moved to `future/`, do not ship)
`sandbox`, `host-proxy`, `arena`, `map`, `memory`, `plan`, `diff`, `tui`,
plus all provider/OAuth/Vercel-gateway/model-router code.

---

## 6. Core behavior spec

### 6.1 `spectre scan <path>`
- Runs Semgrep with `packages/scanner/rules/*.yaml` against the path.
- Also runs the secret detector (regex + entropy) on the same files.
- Prints findings: `severity  file:line  title  → fix`.
- Exit code: `0` if no findings at/above the block threshold, `1` otherwise.
- Respects `.spectrerules` if present (suppress rules, set block threshold).

### 6.2 `spectre init`
- Scaffolds, in the current repo: `.spectrerules`, a git `pre-commit` hook that
  runs `spectre scan --staged --fail-on-block`, and (if `.github/` exists) the
  PR bot workflow.
- Idempotent — never overwrites an existing file.

### 6.3 Pre-commit hook
- Scans staged files only.
- Blocks the commit (exit 1) if any finding is at/above the block threshold
  (default: `critical`).
- Prints the finding + fix so the dev knows what to do.

### 6.4 PR bot (GitHub Action)
- Runs on `pull_request`.
- Scans changed files, posts inline comments on findings.
- Requests changes (blocks merge) if any critical finding exists.
- This is the growth wedge: it reaches devs who never installed the CLI.

### 6.5 MCP server
- Exposes `spectre_scan`, `spectre_deploy_gate`, `spectre_rules` as MCP tools.
- Lets Claude Code call the scanner natively mid-session.

### 6.6 `spectre watch [path]`
- Long-lived session: scans the workspace once, then watches for writes
  (300ms debounce) and rescans changed files. Advisory only — no exit codes,
  never blocks.
- Prints only NEW findings per file per event; a file going clean prints `✓`.
- Same rules + `.spectrerules` policy as `spectre scan` (suppress + blockOn
  respected for display; nothing is blocked).
- Ctrl+C ends with a session summary (files scanned, open findings).
- This is the "launch Spectre and start working" mode: run it in one terminal
  while an AI agent (or human) edits in another.

### 6.7 `spectre guard <agent> [path]`
- The supervisor harness: launches an AI agent *under* Spectre supervision so
  the user runs one command in a repo and works with a security-enforced agent.
- `agent` ∈ {`opencode`, `claude`}. Errors with an install hint when the
  agent's binary is not on PATH.
- Registers Spectre's integration **idempotently** before spawn:
  - `opencode`: adds the plugin (absolute path to the built plugin while
    unpublished) to `opencode.json` `plugin` array + registers the MCP server.
  - `claude`: merges `mcpServers.spectre` into `.claude/settings.json`
    (node + absolute path to the built MCP server). Never clobbers other keys.
- Spawns the agent with `cwd=path`, `stdio: inherit`; guard's exit code is the
  agent's exit code. Config files persist after exit (removing Spectre =
  removing those keys).
- `--dry-run` prints the exact config changes without writing or spawning.
- Spectre still calls no LLM: the agent owns the model; Spectre owns the gate.

---

## 7. The rules (verified state)

Rewritten with correct Semgrep syntax and verified against fixtures:
**7/7 known vulns caught, 0 false positives.**

Current rule coverage (19 rules, all verified against the fixture corpus):
- `injection.yaml` — SQL injection (template literal), eval/new Function, command injection
- `auth.yaml` — plaintext password compare, JWT without expiry, weak hash (md5/sha1)
- `xss.yaml` — innerHTML assignment with dynamic data (sanitize-call exempt)
- `secrets.yaml` — hardcoded Anthropic key, AWS key (language-scoped regex)
- `rls.yaml` — unscoped Drizzle select/findMany, Prisma findMany-without-where, IDOR route params
- `access-control.yaml` — missing rate limiting (express `$PATH`-regex + nextjs), no CAPTCHA, race conditions (balance, Stripe idempotency)

Cut during step 5 (could not be made precise, per rule-authoring law):
- `rls-missing-user-scope-raw-sql` — fired on every parameterized SELECT lacking a literal `user_id` in WHERE
- `rls-postgres-table-no-rls` — pattern-not is match-range-relative; "no ALTER anywhere in file" isn't expressible
- `rls-prisma-findunique-no-user-check` — false-positived on the post-hoc ownership check its own message recommended

**Rule authoring law:** a rule ships only if (a) it fires on a vulnerable
fixture and (b) it produces zero findings on the clean corpus. No exceptions.

---

## 8. The metric that matters

**False-positive rate on clean code.** A security tool that cries wolf gets
uninstalled in a day. Track two numbers on every change:
- **Recall:** % of known-vulnerable fixtures caught. Target: 100% of what we claim.
- **False-positive rate:** findings on clean corpus. Target: 0.

Not stars. Not feature count. These two.

---

## 9. Known gaps / honest state

- Rules: **19 shipped, all verified against the corpus: 18/18 vuln fixtures
  caught, 0 findings across 11 clean files** (brew semgrep 1.172, 2026-08-13).
  3 unsound rules cut — see §7.
- TypeScript: **shared + rules + scanner + cli + deploy-gate + mcp + opencode-plugin
  all compile.** CLI: `scan` + `init` + `watch` + `guard` (supervisor harness, §6.7).
  MCP verified via JSON-RPC handshake + live tool call. opencode-plugin rewritten
  against the real @opencode-ai/plugin 1.18 API (compile-verified; a live OpenCode
  session with it is part of dogfooding). pr-bot still unwired.
- Deferred packages (`sandbox`, `host-proxy`, `agent`, `arena`, `map`,
  `memory`, `plan`, `diff`, `tui`) + `apps/vscode-extension`: moved to
  `future/`. Not built, not shipped.
- Secret detector entropy logic: **tested against the real module**
  (`secrets.test.ts` imports `src/scan.ts`). 23/23 vitest green from repo root.
- Accepted FP risk: `rate-limit-express-api-unprotected` (WARNING) exempts
  common limiter arg names; an exotic middleware name on a 2-arg POST route
  still flags a warning. Does not block (default threshold is critical).

---

## 10. Build order (do not reorder)

1. **Verify locally** — `sh packages/scanner/eval/run-eval.sh` shows 7/7 on your Mac. ✅ DONE (2026-08-13, brew semgrep 1.172)
2. **Cut scope** — `git mv` deferred packages to `future/`. ✅ DONE (9 packages + vscode-extension moved; note: repo was not yet a git repo)
3. **Compile core** — `pnpm --filter @spectre/shared --filter @spectre/scanner --filter @spectre/cli build`. Fix type errors. Strip cli imports of moved packages. ✅ DONE (incl. rules pkg)
4. **Wire `spectre scan`** — CLI shells to Semgrep, parses JSON, prints findings. `scan vulnerable.ts` → 7 findings. ✅ DONE (7 findings, exit 1; safe.ts → 0 findings, exit 0)
5. **Grow the eval** — 15+ vuln fixtures, 10+ clean files (use your own past code). Re-verify rls + access-control rules here; fix or cut them. ✅ DONE (18 vuln / 11 clean; 16 rules verified, 3 cut)
6. **Dogfood 2 weeks** — `spectre init` on a real project. Fix every false positive. ← **NEXT**
7. **Open source** — README leads with the one sentence + 7/7 result. Ship PR bot. Tag v0.1.0.

Steps 3–6 add **zero** new features. If you reach for arena/gateway/providers,
that's avoidance. Compile, wire, dogfood, measure.

---

## 11. Definition of done for v0.1

- [x] `pnpm build` passes for scanner + cli (+ shared + rules; mcp still pending)
- [x] `spectre scan` catches all fixtures, 0 false positives on clean corpus
- [x] eval corpus ≥ 15 vuln + 10 clean, green (18 vuln / 11 clean)
- [x] rls.yaml + access-control.yaml either verified or removed (verified after fixes; 3 rules removed)
- [x] `spectre init` scaffolds hook + PR bot idempotently
- [x] `spectre watch` session verified live (write vuln file → finding streams; fix → clean ✓)
- [ ] Used on ≥1 real project for 2 weeks; false-positive rate measured and low
- [ ] README + MIT license + public repo + v0.1.0 tag
- [ ] PR bot posts a real inline comment on a real PR

## 12. Explicitly out of scope for v0.1 (park these)

Pricing, paid tiers, hosted dashboard, team policies, JetBrains plugin,
SBOM, Secrets Manager auto-migration, model arena, multi-provider, Vercel
gateway modes, sandbox. Revisit only after v0.1 has real users who keep it
installed.
