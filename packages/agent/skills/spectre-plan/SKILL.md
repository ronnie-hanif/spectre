---
name: spectre-plan
description: >
  Write or revise a plan.md (or inline plan). Never implement. Supports the
  annotation cycle: human edits notes into the plan, agent updates the document.
user-invocable: true
---

# Spectre Plan

Produce a plan clear enough that implementation is mechanical. Do not write product code.

**Announce:** "Using spectre-plan."

## Modes

### Inline
For bounded work: present the plan in the conversation using the outline below.
Optionally also write `docs/specs/YYYY-MM-DD-<slug>/plan.md` if the human wants persistence.

### Spec-backed
Requires `research.md` (and preferably alignment with the human on it).
Write/update only `docs/specs/YYYY-MM-DD-<slug>/plan.md`.

## Exclusive output

You may update planning artifacts under `docs/specs/**` only. No product source changes.
End with: **Plan ready for review.** Then STOP.

## Annotation cycle

When the human says they added notes ("I annotated plan.md", "address the notes"):
1. Read the plan file
2. Address every note in place
3. Re-present the full updated plan (not a diff-only reply)
4. End with **Plan ready for review.** STOP. Do not implement.

Repeat until the human approves.

## plan.md outline

```markdown
# Plan: <title>

## Approach
## Security considerations
## Files to touch (create / modify / delete)
## Out of scope
## Tasks
- [ ] Task 1 — concrete, file-level
- [ ] Task 2
## Validation
- [ ] typecheck / tests / spectre scan
## References
```

## Planning rules

- Prefer reuse over new abstractions (need ≥2 consumers for shared infra)
- Preserve existing behavior unless the human asked to change it
- Include code snippets for non-obvious changes
- Keep the plan proportional — if it balloons, stop and simplify
