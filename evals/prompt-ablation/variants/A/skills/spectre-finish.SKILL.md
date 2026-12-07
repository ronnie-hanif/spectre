---
name: spectre-finish
description: >
  Validate completed work with the harness verify gate (scan + typecheck).
  Trigger on "finish", "wrap up", "review this", or after implement completes.
user-invocable: true
---

# Spectre Finish

Validate before calling the work done. **Completion = verify evidence, not model prose.**

**Announce:** "Using spectre-finish."

## Verify gate (harness-enforced)

The harness already ran deterministic verification and injected evidence into this turn:

- **scan** — Spectre Semgrep + secrets; 0 critical required
- **typecheck** — detected project command (tsc / cargo check / …), or skipped if none

If evidence says **VERIFY FAIL**, you MUST NOT claim done. List fixes and stop.
If **VERIFY PASS**, you may write the Done report.

## Checklist

1. Cite the verify evidence (pass/fail, counts, typecheck command).
2. Diff against the plan — anything outside approved scope?
3. All plan.md todos marked done? If not, explain.
4. Security pass notes (authz, secrets, injection) beyond what scan caught.
5. Done report (only on VERIFY PASS), optionally `docs/specs/.../done.md`:
   - what shipped
   - how validated (quote verify summary)
   - residual risks

Do not open a PR or push unless the human asks.
