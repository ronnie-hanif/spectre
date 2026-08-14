---
name: spectre-finish
description: >
  Validate completed work: diff review, tests, spectre scan, security checklist.
  Trigger on "finish", "wrap up", "review this", or after implement completes.
user-invocable: true
---

# Spectre Finish

Validate before calling the work done.

**Announce:** "Using spectre-finish."

## Checklist

1. Diff against the starting point — anything outside the approved plan?
2. All plan.md todos marked done? If not, either finish them or explain.
3. Run project typecheck / tests if present.
4. Run `spectre scan` on touched paths (or ask the user to) and resolve criticals.
5. Security pass:
   - authz on new endpoints
   - no secrets in code
   - inputs validated / parameterized
   - no new XSS / injection sinks
6. Write a short **Done report** in chat (and optionally `docs/specs/.../done.md`):
   - what shipped
   - how validated
   - residual risks

Do not open a PR or push unless the human asks.
