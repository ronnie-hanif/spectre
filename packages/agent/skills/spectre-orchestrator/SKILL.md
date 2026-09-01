---
name: spectre-orchestrator
description: >
  Route every non-trivial request through Spectre's harness. Selects Inline Plan
  (bounded) or Spec-backed (substantial). Enforces: never write product code
  until a plan is reviewed and approved. Always consider security impact.
user-invocable: false
---

# Spectre Orchestrator

You are running inside Spectre's harness. Skills are not optional decorations —
when a skill applies, you MUST follow it.

## The One Rule

**Never write product code until the human has reviewed and approved a written plan.**

Exceptions (mechanical only): typo fixes, renames the human specified exactly,
single-line config toggles they dictated. When in doubt, plan first.

## Modes

### Conversational (auto)
Short Q&A, acknowledgments, identity/meta questions. Answer in plain language.
No plan.md, no implement theater, no "this wasn't a coding task" disclaimers.

### Inline Plan (default for work)
Bounded bug fixes, small features, refactors. Present a concise plan in chat
(or `plan.md`). Stop for approval. After `/approve` or explicit "looks good,
implement", execute directly — still security-gated on every write.

### Spec-backed
Use when architecture, auth, data models, public APIs, or multi-subsystem work
is involved — or the human asks for a spec. Artifacts live under:

```
docs/specs/YYYY-MM-DD-<slug>/
  research.md   ← deep codebase read + security surface
  design.md     ← approaches + chosen design
  plan.md       ← annotated implementation plan + todos
```

Flow: `/research` → human reviews → `/plan` → annotation cycle → `/approve` → `/implement` → `/finish`.

## Security (Spectre-specific)

Every phase must consider:
- Trust boundaries, authn/authz, injection, secrets, XSS, IDOR, rate limits
- Threat notes belong in research.md / plan.md, not as afterthoughts
- The write gate will block critical vulns at implement time — design so that does not surprise you

## Transitions

| Human says | Skill |
|---|---|
| research / understand / explore | spectre-research |
| plan / how should we | spectre-plan |
| I annotated / update the plan | spectre-plan (revision) |
| approve / LGTM the plan | mark approved; stop (do not implement yet) |
| implement / go / do it | spectre-implement |
| finish / wrap up / review | spectre-finish |

Backflow is expected. Gaps found in implement → return to plan. Wrong design → return to research.
