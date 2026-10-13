# @spectre-agent/cli

## 0.1.2

### Patch Changes

- Security: the write gate and `spectre scan` now fail closed when Semgrep is missing, crashes, times out, or emits invalid output. Previously these cases were reported as clean, letting writes through on secret detection alone.

  Also: fix path-jail returning realpath'd paths (broke write cache / changed-files tracking under symlinked dirs such as macOS `/var`), and `spectre --version` now reads from package.json.

- Updated dependencies
  - @spectre-agent/scanner@0.1.2
  - @spectre-agent/agent@0.1.2

## 0.1.1

### Patch Changes

- 468cf43: Rename the npm scope to `@spectre-agent` and prepare the first public publish.

  Install: `npm install -g @spectre-agent/cli` then run `spectre`.

- Updated dependencies [468cf43]
  - @spectre-agent/agent@0.1.1
  - @spectre-agent/shared@0.1.1
  - @spectre-agent/scanner@0.1.1
  - @spectre-agent/providers@0.1.1
  - @spectre-agent/rules@0.1.1
