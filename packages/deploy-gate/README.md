# @spectre-agent/deploy-gate

A CI/deploy-time security gate for [Spectre](https://github.com/ronnie-hanif/spectre):
run the same Semgrep + secret scanning that guards agent writes as a
pass/fail check in your pipeline, so insecure code can't ship even if it
was written without the agent.

Used by the Spectre MCP server and the PR review workflow; the library API
lives in `gate.ts` and returns structured findings with a block decision at
your chosen severity threshold.

Requires Semgrep on PATH. MIT.
