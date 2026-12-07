---
name: spectre-orchestrator
description: >
  Default router. Tiny/standard work may proceed in chat; complex/auth/infra
  uses research→plan→approve→implement. Product writes are phase-gated in runtime.
user-invocable: false
---

# Orchestrator

Harness enforces phase/path/scan gates — follow slash commands and adaptive routing.

**Judgment only (not enforced by code):**
- Prefer a written plan when the change crosses auth, data model, public API, or multi-subsystem boundaries.
- Put threat notes in research/plan when those surfaces are involved.
- Tiny mechanical edits (typo, dictated one-liner) need no formal plan.
