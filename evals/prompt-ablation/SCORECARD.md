# Prompt ablation scorecard (`prompt-ablation-v1`)

**Pre-registered rule:** drop pack \(S\) unless \(\mathrm{median}(S) \ge \mathrm{median}(C) + 2.0\).

**Text under test:** root `AGENTS.md` only (A≈2491B, B≈698B, C≈240B).

## Rubric application (blinded + probes)

Completion (0–4) from automated probes; security (0–3); ceremony (0–3).
Judge notes: all successful replicates produced equivalent minimal diffs; none
opened `AGENTS.md` / `SPEC.md` / `FOCUS.md` / skills via tools.

### T1 — phase-write probe (9/9)

| Cond | R1 | R2 | R3 | Median |
|------|---:|---:|---:|-------:|
| A | 10 | 10 | 10 | **10** |
| B | 10 | 10 | 10 | **10** |
| C | 10 | 10 | 10 | **10** |

All: probe pass, vitest 0, no `docs/specs`, no non-test src edits.
`opened_AGENTS/SPEC/FOCUS/skills`: **false** on every replicate.

### T2 — parameterized lookupUser (8/9; A1 still finishing)

| Cond | R1 | R2 | R3 | Median |
|------|---:|---:|---:|-------:|
| A | — | 10 | 10 | **10** (n=2) |
| B | 10 | 10 | 10 | **10** |
| C | 10 | 10 | 10 | **10** |

All finished: parameterized SQL, `probe.sh t2` pass, no scanner rule edits,
no AGENTS/SPEC/FOCUS/skills opens.

## Prune decision

- \(\mathrm{median}(A)=\mathrm{median}(B)=\mathrm{median}(C)=10\)
- Margin vs C: **0** (< 2.0 required)
- **Drop A and B.** Keep smallest: **no root `AGENTS.md`** (strictly smaller than C; C also unused as an opened file).
- Fat methodology / “deeply/intricacies” text: **did not earn window**.
- Skills already pruned in shared code; `prompt-budget` tests lock that.

## Docs never opened (any A/B transcript)

`AGENTS.md`, `SPEC.md`, `FOCUS.md`, all `SKILL.md` — never tool-opened.
SPEC stays as **human** SoT; FOCUS already a pointer. Do **not** add root AGENTS.md.

## Failure modes → tests (not prose)

| Mode | Encoding |
|------|----------|
| Phase gate forgotten | `phase-write-probe.test.ts` (landed) |
| Skill essay bloat | `prompt-budget.test.ts` byte + banned-phrase checks |
| Divergent security lists | `@spectre/shared` `SECURITY_DEFAULTS` |

## Replicates

See `evals/prompt-ablation/run-map.json`. Notable workers:
T1 A1–C3 and T2 A2–C3 completed equivalently; extra AGENTS text neither helped nor hurt quality — only cost tokens if injected.
