# @spectre-agent/opencode-plugin

Spectre's write gate as an [OpenCode](https://opencode.ai) plugin: it
intercepts `write` / `edit` / `apply_patch`, scans the change with Semgrep +
secret rules in real time, and blocks critical findings before they land —
the same gate the Spectre CLI enforces, inside your existing agent.

Register it in `opencode.json`:

```json
{ "plugin": ["@spectre-agent/opencode-plugin"] }
```

(or just run `spectre guard opencode` from
[@spectre-agent/cli](https://www.npmjs.com/package/@spectre-agent/cli) and let
Spectre wire it up). A background watcher also keeps
`.spectre-scan-results.json` fresh for the session.

Requires Semgrep on PATH. Part of
[Spectre](https://github.com/ronnie-hanif/spectre). MIT.
