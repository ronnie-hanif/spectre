# @spectre-agent/cli

The `spectre` command — an open-source coding agent with security built in.
Every file the agent writes is Semgrep + secret scanned *before* it lands;
critical findings block the write.

```bash
# Requires Node ≥ 20 and Semgrep (the write gate runs on it)
brew install semgrep            # macOS — or: pipx install semgrep
npm install -g @spectre-agent/cli

cd your-project
spectre                         # interactive agent chat
```

Spectre checks for Semgrep at startup and exits with install instructions
rather than running unscanned — the gate fails closed, never silently open.

## Commands

| Command | What it does |
|---|---|
| `spectre [path]` | Interactive agent: research → plan → approve → implement → verify, with the write gate on every edit |
| `spectre scan [path]` | One-shot security + secret scan (`--staged`, `--files <list>`, `--format json` for CI) |
| `spectre watch [path]` | Live session: scan the workspace, then stream findings on every write |
| `spectre init [dir]` | Scaffold `.spectrerules`, a git pre-commit hook, and the PR bot workflow |
| `spectre guard <agent>` | Run an external agent (`claude`, `opencode`) under Spectre supervision |
| `spectre auth` | Show stored provider credentials |

In chat: `/connect` a provider (Anthropic, OpenAI, or any OpenAI-compatible
endpoint — Vercel AI Gateway, Ollama, proxies), pick a permission preset
(Cautious / Balanced / Autopilot), and work. `/finish` runs the deterministic
verify gate — scan + typecheck — and Done requires **VERIFY PASS**.

Part of [Spectre](https://github.com/ronnie-hanif/spectre). MIT.
