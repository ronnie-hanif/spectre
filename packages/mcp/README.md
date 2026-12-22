# @spectre-agent/mcp

Spectre as an MCP server — brings the scan, deploy gate, and rules to any
MCP-compatible agent (Claude Code, OpenCode, Cursor, …), even if that agent
has no security gate of its own.

Claude Code (`.claude/settings.json`):

```json
{
  "mcpServers": {
    "spectre": { "command": "npx", "args": ["@spectre-agent/mcp"] }
  }
}
```

OpenCode (`opencode.json`):

```json
{
  "mcp": {
    "spectre": { "type": "local", "command": ["npx", "@spectre-agent/mcp"] }
  }
}
```

Requires Semgrep on PATH (`brew install semgrep` or `pipx install semgrep`) —
scans fail closed when it is missing. Part of
[Spectre](https://github.com/ronnie-hanif/spectre). MIT.
