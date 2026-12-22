# Spectre AUDIT.md — Phase 1 (code-backed)

**Branch audited:** `cursor/prompt-ablation-d9f7` (ahead of `main` with prompt-prune work)  
**Date:** 2026-12-07  
**Method:** Code/tests preferred over docs. Doc≠code conflicts called out explicitly.  
**Phase 2 not started** — awaiting approval.

---

## a) Inventory

### Monorepo layout (active)

```
/
  packages/
    shared/           types + SECURITY_DEFAULTS
    scanner/          Semgrep + secrets (write gate engine)
    rules/            .spectrerules loader
    providers/        Anthropic / OpenAI / OpenAI-compatible
    agent/            chat, tools, harness, skills, permissions
    cli/              bin: spectre
    mcp/              MCP server (secondary)
    opencode-plugin/  OpenCode write intercept (secondary)
    deploy-gate/      pre-deploy scorecard
    pr-bot/           Action YAML only — no TS src / no build
  future/             DEFERRED (sandbox, host-proxy, arena, …) — do not build
  evals/prompt-ablation/  ablation harness (AGENTS variants A/B/C)
  SPEC.md / FOCUS.md / README.md / CONTRIBUTING.md / SECURITY.md
```

Root `package.json` scripts: `build`, `dev`, `test` (vitest workspace), `lint`/`typecheck` (pnpm -r — **no package defines these scripts**; they no-op), `sandbox:build` points at `packages/sandbox` which **does not exist** (sandbox lives under `future/sandbox`).

`pnpm -r build` builds **10 of 11** workspace projects (`pr-bot` skipped — no `build` script).

### Per package

| Package | Entry | Build | Test | Status |
|---------|-------|-------|------|--------|
| `@spectre-agent/shared` | `src/index.ts` → `dist/` | `tsc` | `vitest run` (no `__tests__` present) | Real types + `security-defaults.ts` |
| `@spectre-agent/scanner` | `src/index.ts` (`scan.ts`, `daemon.ts`) | `tsc` | `vitest run` + `eval/run-eval.sh` | Real; needs Semgrep on PATH |
| `@spectre-agent/rules` | `src/loader.ts` | `tsc` | script exists; **no test files** | Real loader |
| `@spectre-agent/providers` | `auth.ts`, `client.ts`, `catalog.ts` | `tsc` | auth tests | Real HTTP completions |
| `@spectre-agent/agent` | `chat.ts` → exported `runChat` | `tsc` | rich `__tests__/` | Real harness |
| `@spectre-agent/cli` | `bin: spectre` → `src/index.ts` | `tsc` | script exists; **no CLI unit tests found** | Real: bare chat, `scan`, `watch`, `init`, `guard`, `auth` |
| `@spectre-agent/mcp` | `bin: spectre-mcp` | `tsc` | script; **no tests** | Real secondary |
| `@spectre-agent/opencode-plugin` | `src/index.ts` | `tsc` | script; **no tests** | Real secondary |
| `@spectre-agent/deploy-gate` | `src/gate.ts` | `tsc` | script; **no tests** | Real library |
| `@spectre-agent/pr-bot` | **none** — only `spectre-review.yml` + README | **no build** | script; **no tests** | Stub / Action packaging only |

### Snapshot evidence (this environment)

| Check | Result |
|-------|--------|
| `pnpm -r build` | PASS (10/11) |
| `pnpm typecheck` / `pnpm lint` | Exit 0 but **no scripts** — false green |
| `pnpm --filter @spectre-agent/agent test` | PASS 107 tests (workspace vitest also pulls scanner/providers) |
| `sh packages/scanner/eval/run-eval.sh` | **PASS: 18/18 vuln, 0 FP on 11 clean** |

---

## b) Gate trace (product write/edit)

Chat path: `executeToolCall` → permission → `runTool` → write/edit.

### 1. Permission (before tool)

- `/workspace/packages/agent/src/chat.ts` ~347–422 — `permissions.decide` then `runTool`
- Write/edit: `/workspace/packages/agent/src/permissions.ts` ~92–100 — risk-based via `change-risk.ts`
- Bash: `/workspace/packages/agent/src/permissions.ts` ~74–86 — `classifyBash` **first**; deny/destructive cannot be session-always-bypassed

### 2. `validate_pre` (when `ctx.harness` present)

Order declared fail-closed: `/workspace/packages/agent/src/harness/validate-pre.ts` 18–73

| Step | File:lines | Fail-closed? | Notes |
|------|------------|--------------|-------|
| Path jail | `validate-pre.ts:27-30` → `path-jail.ts:12-79` | **Yes** | Empty / outside / symlink escape rejected |
| Phase | `validate-pre.ts:33-42` + `state.ts:100-106` | **Yes** for product | Allows product only in `chat`\|`implement`\|`finish` |
| Main/master | `validate-pre.ts:44-52`, `75-82` | **Yes when git OK** | **Fail-open if `git rev-parse` fails** → not protected |
| Scope | `validate-pre.ts:54-70` | **Yes when configured** | Only `implement`\|`finish` + non-empty `scopeGlobs` |

Planning artifacts (`docs/specs/**`, `.spectre/**`) — `state.ts:86-94`: waive phase/main/scope; **jail still runs**.

**Harness absent:** `tools/index.ts` `harnessWriteBlock` ~360 — returns null → **validate_pre skipped** (jail + gateWrite still run).

### 3. Path jail again + `gateWrite`

- `resolveInProject` / `jailPath` again in write/edit (`tools/index.ts`)
- `gateWrite` `tools/index.ts` ~56–113: temp file → `scanFiles` → `.spectrerules` → `blockOn` (default critical)
- Scan throw → **fail-closed** (`scannerError`, blocked)
- Secrets: `scanner/src/scan.ts` ~104–111, 281–289 — severity critical → blocked under default `blockOn`
- **Semgrep missing / empty stdout / parse fail:** `scan.ts:177-183` returns `[]` — **fail-open for Semgrep half** (secrets still run)

### 4. Bash policy

- Classifier: `harness/bash-policy.ts` 46–135 (deny wipe; ask destructive/dynamic-shell/push/publish/network; safe allowlist; autopilot allows unclassified)
- **Gated before spawn in chat** (`chat.ts` decide → then `toolBash`)
- `toolBash` itself (`tools/index.ts` ~382+) — **no classify**; direct `runTool("bash")` bypasses policy

### 5. `/finish` verify

- `chat.ts` ~721–766: `planVerification` → `runVerify` or `runPlannedVerify`
- `verify.ts` ~119–136: `ok = scan.ok && typecheck.ok`; scan ok ⇔ 0 criticals
- No typecheck command → typecheck `ok: true` (**skip / fail-open**)
- Done: prompt + evidence (`formatVerifyForPrompt`) — **not a hard lock** stripping model “Done” text

### Unused / prose-only adjacent

- `SessionPolicy.allowedPaths` / `deniedPaths` compiled in `session-policy.ts` — **never enforced**
- `VerifyPlan.runTests` always false — unused

---

## c) State machine (verified in code)

### Phases (`HarnessPhase` — `state.ts:7-13`)

`chat | research | plan | approved | implement | finish` — all exist.

| Transition | Code | Product writes |
|------------|------|----------------|
| Freeform in `chat` → adaptive | `chat.ts` ~205–220 + `task-router.ts` + `workflow.ts` | tiny/standard: stay chat + `planApproved`; complex → research |
| `/chat` | `chat.ts` ~568 | allowed |
| `/research` | `chat.ts` ~648 | blocked (specs only) |
| `/plan` | `chat.ts` ~674 | blocked (specs only) |
| `/approve` | `chat.ts` ~690 → `approved` + `planApproved` | **blocked** until `/implement` (`phaseAllowsProductWrite` excludes `approved`) — matches SPEC “none yet” |
| `/implement` \| `/go` | `chat.ts` ~706 | allowed if approved |
| `/finish` \| `/finish --full` | `chat.ts` ~721 | allowed; verify runs |

Slash extras present: `/workflow`, `/scope`, `/allow-main`, `/runs`, `/permissions`, `/models`, `/connect`, `/cost`, `/perf`, `/status`, `/help`, `/exit`.

### Permissions

Presets `cautious | balanced | autopilot` — `permissions.ts` + `PRESET_RULES`.  
**Conflict with SPEC §6:** SPEC says Balanced write/edit = `ask`; code uses **change-risk** (Balanced: low/medium **allow**, high **ask**). Autopilot write/edit allow (bash still ask on high-risk patterns) — closer to SPEC.

---

## d) Providers

| Provider | Implementation | Stub? |
|----------|----------------|-------|
| `anthropic` | `providers/src/client.ts` — real `api.anthropic.com` fetch | **Real** |
| `openai` | OpenAI chat completions API | **Real** |
| `openai-compatible` | base URL + optional key (Gateway/Ollama/proxy) | **Real** |
| `gemini` / `copilot` / etc. | Only on deprecated `ProviderName` union in `shared/types.ts` | **Not implemented** (deferred — matches SPEC) |

Auth: encrypted store + env fallbacks (`auth.ts`). Catalog: `catalog.ts`.

---

## e) Prose audit (no deletes in Phase 1)

| Path | Bytes | Claim classes (top) |
|------|------:|---------------------|
| `SPEC.md` | 8539 | SoT; some **restates_code**; Balanced write ask = **doc≠code** |
| `FOCUS.md` | 801 | Pointer — OK |
| `README.md` | 8836 | User-facing **restates_code** of harness |
| `CONTRIBUTING.md` | 1732 | Mostly current; root `sandbox:build` still **stale** vs `future/` |
| `SECURITY.md` | 1719 | Host-agent v0.1 — OK after rewrite |
| `packages/agent/src/system.ts` | 1525 | Slim; gates **restates** briefly; judgment working rules |
| `skills/spectre-orchestrator` | 636 | Judgment (when to plan) + restates phase |
| `skills/spectre-research` | 449 | Judgment (Security surface section) |
| `skills/spectre-plan` | 410 | Judgment (proportional plans) |
| `skills/spectre-implement` | 446 | Soft “don’t claim Done” (**enforceable** soft) |
| `skills/spectre-finish` | 342 | Restates verify (**restates_code**) |
| `evals/prompt-ablation/variants/*/AGENTS.md` | 240–2491 | Eval-only; ablation said drop fat packs |
| `.cursor` / root `AGENTS.md` | — | **Absent** on product branch (intentional) |

OpenCode / `spectre init` CLAUDE.md / MCP tool blurbs: security lists now share `SECURITY_DEFAULTS` (good); still soft instructions.

---

## f) Deferred (do not build)

Per SPEC + `future/`: Docker sandbox, host-proxy-as-LLM-path, arena, Atelier catalog, hosted dashboard, Gemini/Copilot first-class, vscode-extension. Root `sandbox:build` is a **stale pointer** — fix in Phase 2 as docs/script hygiene only, do not implement sandbox.

---

## Doc ≠ code conflicts (report only)

1. **SPEC Balanced write/edit = ask** vs **code risk-based allow for low/medium** (`permissions.ts` + `change-risk.ts`).
2. **Root `pnpm sandbox:build`** → `packages/sandbox` missing; real Dockerfile under `future/sandbox`.
3. **Root `typecheck`/`lint`** no-op (no package scripts) — CI may look green without checking types via those scripts (build still runs `tsc`).
4. **Semgrep unavailable → empty findings** (`scan.ts:177-183`) vs SPEC “every write scanned” — secrets still scanned; Semgrep half fail-open.
5. **`@spectre-agent/pr-bot`**: SPEC lists PR bot as shipping; package has workflow YAML only, no buildable TS.

---

## Priority summary

### P0 — blockers / gate integrity

| ID | Issue | Severity |
|----|-------|----------|
| P0-1 | Semgrep spawn failure / empty output → **fail-open** on SAST half of write gate | Gate integrity |
| P0-2 | `isProtectedBranch` returns false when git fails → main protection **fail-open** | Gate integrity |
| P0-3 | Direct `runTool("bash")` without chat permission path = ungated bash | Bypass if any caller skips chat |

*Not currently red:* build PASS, scanner eval PASS 18/18, agent tests PASS in this env **with Semgrep installed**.

### P1 — gaps vs SPEC / product completeness

| ID | Issue |
|----|-------|
| P1-1 | SPEC vs Balanced risk-based permissions — pick stricter or update SPEC |
| P1-2 | `pr-bot` not a real package (YAML-only); Action may live elsewhere |
| P1-3 | Root typecheck/lint scripts are no-ops — wire to `tsc --noEmit` / eslint or remove |
| P1-4 | Root `sandbox:build` broken path |
| P1-5 | No tests for mcp / opencode-plugin / deploy-gate / rules / cli / shared |
| P1-6 | Done claim not mechanically blocked (prompt-only) |
| P1-7 | Unused `SessionPolicy.allowedPaths`/`deniedPaths` |
| P1-8 | Typecheck skipped ⇒ verify still PASS |

### P2 — polish

| ID | Issue |
|----|-------|
| P2-1 | Further skill/SPEC prose dedupe (ablation already dropped fat AGENTS) |
| P2-2 | `/perf` telemetry exists; harness-tax not productized |
| P2-3 | `VerifyPlan.runTests` dead field |
| P2-4 | Deprecated `ProviderName` aliases in shared types |

---

## Phase 1 STOP

Awaiting approval before Phase 2 (fix order: install/build → typecheck wiring → unit tests → scanner eval → gate integration → CLI smoke).

**Recommended Phase 2 first cuts if approved:** P0-1 Semgrep fail-closed; P0-2 protected-branch fail-closed when git unavailable or explicitly “unknown”; P1-3 typecheck scripts; P1-1 SPEC/permission alignment (stricter reading = keep risk-based but document, or restore Balanced ask-all-writes).
