# @spectre-agent/rules

Loads and applies Spectre's security rules and project rule files.

- **`SpectreRulesLoader`** — discovers `.spectrerules` (and compatible rule
  files) from the project root upward and parses them into the rule set the
  scanner and agent prompts use.
- Rules shape both sides of the gate: what the scanner blocks, and the
  security-defaults guidance the agent is given before it writes.

Part of [Spectre](https://github.com/ronnie-hanif/spectre). Most users get
this via [@spectre-agent/cli](https://www.npmjs.com/package/@spectre-agent/cli). MIT.
