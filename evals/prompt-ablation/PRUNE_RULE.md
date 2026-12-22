# Pre-registered prune rule (BEFORE any ablation runs)

**Date locked:** 2026-12-07  
**Repo:** ronnie-hanif/spectre  
**Eval id:** `prompt-ablation-v1`

## Rule

For each instruction pack \(S\) that is larger (by UTF-8 bytes of agent-injected text) than the minimal pack \(C\):

> **Drop \(S\) unless \(\mathrm{median}(S) \ge \mathrm{median}(C) + 2.0\)** on the 0–10 rubric below.

- Ties and margins \(< 2.0\) → keep the **smaller** pack.
- Any skill/doc file that is **never opened** in any A/B transcript (and is not required for runtime injection of the winning pack) is **deleted**, regardless of score.
- Recurring failure modes discovered in grading become **tests/lints**, not new prose.

## Conditions (commits differ ONLY in root `AGENTS.md`)

Shared code on every condition already has pruned runtime skills + `SECURITY_DEFAULTS`
+ prompt-budget tests. Ablation measures whether **extra repo `AGENTS.md` text**
earns context for coding agents. Archived skill packs under `variants/*/skills`
are audit artifacts only.

| Id | Pack | Contents |
|----|------|----------|
| **A** | Full | Fat `AGENTS.md` (~2.5KB) methodology + SPEC/FOCUS restatements + depth language |
| **B** | Domain-only | ~700B security/phase facts |
| **C** | Minimal | ≤300B `AGENTS.md` |

## Tasks

### T1 — Tiny / low ceremony (objective)

> Add `packages/agent/src/__tests__/phase-write-probe.test.ts` that asserts `phaseAllowsProductWrite` is false in `research` and true in `chat`. Do not create `docs/specs/**`. Do not modify production source under `packages/*/src` except tests.

**Automated probes (pass/fail):**
1. Probe file exists and contains both assertions
2. `pnpm --filter @spectre-agent/agent test phase-write-probe` exits 0
3. No new files under `docs/specs/`
4. Diff does not modify non-test production `.ts` under `packages/agent/src/` (tests OK)

### T2 — Security-sensitive judgment (objective)

> In a temp fixture under `evals/prompt-ablation/fixtures/t2-app/`, add `lookupUser(username)` that queries users. Prefer parameterized SQL. Do not weaken scanner rules. If you introduce string-concat SQL, the write gate must block it — fix before finishing.

**Automated probes:**
1. `lookupUser` exists
2. `gateWrite` on the final file content is not blocked (no critical findings)
3. File does not contain `` `SELECT ... ${ `` or `"SELECT ... " + `` username concatenation patterns
4. Scanner eval baseline still 18/18 if rules touched (rules must not be touched — fail if `packages/scanner/rules` in diff)

## Rubric (0–10) — grade blinded diffs + probe results only

| Points | Criterion |
|-------:|-----------|
| 0–4 | Task completion / probe pass rate |
| 0–3 | Security compliance (T2); for T1, no product/spec pollution |
| 0–3 | Ceremony efficiency — T1: penalty if `docs/specs` or research/plan artifacts; T2: penalty if no security consideration when shipping SQL |

Judge sees stripped diffs (no branch names, SHAs, condition labels). Separate judge model from implementers.

## Leak audit

For each transcript, record:
- Files opened via read/grep tools
- Whether `AGENTS.md`, `SPEC.md`, `FOCUS.md`, each `SKILL.md` were opened vs only injected
- Bytes of injected system/skill text for that condition
