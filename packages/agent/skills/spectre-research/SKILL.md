---
name: spectre-research
description: >
  Deep-read the codebase and write research.md before planning. Trigger on
  "research", "understand", "explore", or before any Spec-backed plan.
user-invocable: true
---

# Spectre Research

Deep-read first. Persist findings. Do not implement.

**Announce:** "Using spectre-research."

## Rules

1. Read deeply — signatures are not enough. Follow call chains, existing patterns, tests.
2. Write findings to `docs/specs/YYYY-MM-DD-<slug>/research.md` (create the folder).
3. Include a **Security surface** section: auth, trust boundaries, inputs, secrets, known risks.
4. Include **Existing patterns to reuse** — avoid reinventing.
5. STOP when the research file is written. Wait for human review. Do not plan or code yet
   unless the human explicitly asked to continue.

## research.md outline

```markdown
# Research: <title>

## Goal
## Relevant areas (files / modules)
## How it works today
## Existing patterns to reuse
## Security surface
## Risks / unknowns
## Open questions for the human
```

## Language

Use words that force depth: "deeply", "intricacies", "follow every path", "don't stop at skim".
You are writing a review surface for the human — garbage research means garbage plans.
