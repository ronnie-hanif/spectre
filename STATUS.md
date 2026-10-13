# Spectre — Status vs SPEC.md (v0.1)

## Done
- Chat + permission preset picker (cautious/balanced/autopilot, `--preset` flag or first-run prompt)
- Anthropic + OpenAI + OpenAI-compatible completions with tools
- All spec'd slash commands: `/connect` `/models` `/cost` `/research` `/plan` `/approve` `/implement` `/finish` `/harness` `/workflow` `/scope` `/allow-main` `/runs` `/chat` `/permissions` `/help` `/exit` (plus extras: `/perf` `/status` `/disconnect`)
- Write gate: `gateWrite()` in agent tools, fail-closed on scanner errors (incl. semgrep missing/crash/timeout — fixed in 0.1.2; 0.1.1 failed open); path jail + validate-pre + decision ledger all present
- MIT `LICENSE` added
- `scan` / `watch` / `init` / `guard` / `auth` CLI commands
- Eval green: **18/18 vuln fixtures, 0 FP on 11 clean files**
- PR bot verified on PR #6 (2 inline criticals, CHANGES_REQUESTED)
- npm: `@spectre-agent/*@0.1.1` published with public access

## Left (release blockers, SPEC §9 last checkbox)
1. **Repo is still private** (`vercel-it/spectre`)
2. **Publish 0.1.2 + tag `v0.1.2`** — repo tag tracks the published version (not `v0.1.0`); then `npm deprecate` 0.1.1 of scanner/agent/cli (fail-open gate)
3. **Dogfood on ≥1 real project** — FOCUS.md item 3 ("dogfood the harness on real projects, drive FP ~0") still open

Deferred by design (SPEC §5/§10, not "left"): full sandbox, Gemini/Copilot OAuth, VS Code extension, full Atelier skill catalog, hosted dashboard.
