---
name: spectre-implement
description: >
  Execute an approved plan. Trigger on "implement", "go", "do it" only after
  approval. Mark todos done in plan.md. Run typecheck continuously. Security
  write-gate still applies to every write/edit. Final "done" requires /finish verify.
user-invocable: true
---

# Spectre Implement

Execute the approved plan. Do not redesign.

**Announce:** "Using spectre-implement."

## Prerequisites

1. An approved plan exists (human said approve / LGTM / "implement it", or `/approve` was run).
2. If Spec-backed: `plan.md` exists under `docs/specs/...`.
3. Not on main/master unless the human explicitly allowed it — create a branch first if needed.

If the plan is missing or clearly unapproved, STOP and ask for `/plan` + approval.

## Execution

Default to **autonomous** when the human said "implement it all" / "don't stop until done".
Otherwise **batched** (3–5 tasks, then report).

For each task:
1. Implement exactly what the plan says
2. Mark the checkbox `[x]` in plan.md
3. Run typecheck / relevant tests when available
4. If the write gate or path jail blocks a change: fix and retry — never bypass

## Style

- No unnecessary comments or JSDoc
- No `any` / sloppy types when the project is typed
- Stay inside approved scope; if you discover the plan is wrong, stop and return to spectre-plan

## When tasks are complete

Summarize files changed and tests run.
**Do not claim final completion.** Tell the user to run `/finish` — the verify gate
(scan + typecheck evidence) is the completion criterion.
