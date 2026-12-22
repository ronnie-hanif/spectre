# @spectre-agent/agent

The agent harness behind [Spectre](https://github.com/ronnie-hanif/spectre):
the interactive chat loop, phased workflow, and the deterministic gates that
make "Done" mean something.

- **Phases** — chat → research → plan → approved → implement → finish.
  Product writes are blocked until a plan is approved.
- **Write gate** — every `write`/`edit` goes through
  [@spectre-agent/scanner](https://www.npmjs.com/package/@spectre-agent/scanner)
  first; critical findings block the change. The gate fails closed: if the
  scanner cannot run, the write does not happen.
- **Validate-pre** — before any write: path jail → phase → protected branch
  (main/master) → workflow scope.
- **Bash policy** — enforced inside the bash tool itself, not just the chat
  layer; destructive / publish / network commands ask even in Autopilot.
- **Verify gate** — `/finish` runs scan + typecheck; a Done claim without a
  passing verify is blocked mechanically.
- **CCR** — large tool outputs are compressed for the model; originals are
  cached under `.spectre/runs/<runId>/` and retrievable by `cache_id`.
- **Ledger** — each session records `workflow_id`, `policy_version`, and
  `decisions.jsonl` under `.spectre/runs/`.
- **Skills** — bundled workflow skills in `skills/` (research, planning,
  review, and more).

Most users want [@spectre-agent/cli](https://www.npmjs.com/package/@spectre-agent/cli),
which embeds this package. MIT.
