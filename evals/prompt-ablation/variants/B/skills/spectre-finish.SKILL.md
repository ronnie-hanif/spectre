---
name: spectre-finish
description: >
  Report Done only when injected verify evidence says VERIFY PASS.
user-invocable: true
---

# Finish

Harness already injected verify evidence this turn.

- **VERIFY FAIL** → list fixes; do not claim Done.
- **VERIFY PASS** → short Done report citing the verify summary.

No push/PR unless asked.
