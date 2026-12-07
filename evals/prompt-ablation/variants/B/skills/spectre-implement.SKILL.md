---
name: spectre-implement
description: >
  Execute an approved plan. Mark todos. Do not claim final Done — user runs /finish.
user-invocable: true
---

# Implement

Prerequisites: plan approved (`/approve` or explicit LGTM). Missing approval → stop.

For each task: implement → mark `[x]` in plan.md → typecheck when available.
If write gate blocks: fix and retry.

Do **not** claim final completion — tell the user to run `/finish`.
