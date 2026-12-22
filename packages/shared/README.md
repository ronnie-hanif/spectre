# @spectre-agent/shared

Shared types and security defaults for the [Spectre](https://github.com/ronnie-hanif/spectre)
packages: permission presets (`cautious` / `balanced` / `autopilot`), severity
levels, finding/session types, and the canonical security-defaults block that
every Spectre surface (agent prompts, OpenCode plugin) shares so the rules
never drift between entry points.

Internal package — most users want
[@spectre-agent/cli](https://www.npmjs.com/package/@spectre-agent/cli). MIT.
