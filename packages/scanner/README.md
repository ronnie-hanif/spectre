# @spectre-agent/scanner

The scanning engine behind Spectre's write gate: Semgrep SAST + secret
detection, wrapped in a fail-closed TypeScript API.

```ts
import { scanFile, scanFiles } from "@spectre-agent/scanner";

const findings = await scanFile("/path/to/file.ts", content);
// Finding: { ruleId, severity: "critical" | "warning" | "info", message, line, ... }
```

- **Fail closed by design.** If Semgrep is missing, errors, or returns
  unparseable output, `scanFile` throws `SemgrepScanError` — it never
  reports a failed scan as a clean one. (Pre-0.2 versions returned `[]` on
  error; that fail-open bug is why this contract exists.)
- **Semgrep is an external dependency** — install it separately
  (`brew install semgrep` or `pipx install semgrep`). The binary can be
  overridden with the `SPECTRE_SEMGREP_BIN` env var.
- **Bundled rules** cover the classics: injection, XSS, unsafe deserialization,
  hardcoded secrets, and more. The eval suite in the repo verifies
  18/18 vulnerability fixtures caught with 0 false positives on clean files.
- **Daemon mode** (`ScannerDaemon`) keeps a warm scanner for editor/agent
  integrations that scan on every write.

Used by [@spectre-agent/cli](https://www.npmjs.com/package/@spectre-agent/cli),
[@spectre-agent/mcp](https://www.npmjs.com/package/@spectre-agent/mcp), and the
OpenCode plugin. Part of [Spectre](https://github.com/ronnie-hanif/spectre). MIT.
