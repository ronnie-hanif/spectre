# Spectre — focused scope

Spectre is an open-source coding agent with security built in: `spectre` opens chat; insecure writes are blocked before they land.

**Source of truth:** [SPEC.md](./SPEC.md). This file is a short pointer — do not duplicate the harness essay here.

## Locked product facts (enforced in code)

- Bare `spectre` → interactive chat
- Write/edit gated by scanner (`gateWrite`); critical blocks
- Harness phases + `validate_pre` (jail, phase, main, scope)
- `/finish` Done requires VERIFY PASS
- Scanner eval bar: `sh packages/scanner/eval/run-eval.sh` → 18/18 vuln, 0 FP

## Deferred

Full Docker sandbox, broad model catalog, Atelier multi-agent catalog, hosted dashboard — see SPEC.

## Metric

False-positive rate on the write gate. Rules that cry wolf get deleted.
