import * as fs from "fs";
import * as path from "path";
import { EventEmitter } from "events";
import type { Finding, ScanResult, Severity } from "@spectre-agent/shared";
import {
  collectScannableFiles,
  detectSecretsInContent,
  getStagedFiles,
  scanFile,
  SCANNABLE_EXTENSIONS,
  shouldIgnorePath,
  type SecretFinding,
} from "./scan";

// Re-exported for existing import sites
export type { Finding, ScanResult, Severity, SecretFinding };

// ─── Scanner daemon ───────────────────────────────────────────────────────────

export class ScannerDaemon extends EventEmitter {
  private workspace: string;
  private rulesPath: string;
  private outputPath?: string;
  private results: Map<string, ScanResult> = new Map();
  private watcher: fs.FSWatcher | null = null;
  private debounceTimers: Map<string, NodeJS.Timeout> = new Map();

  /** outputPath is optional — omit it for advisor sessions (spectre watch). */
  constructor(workspace: string, rulesPath: string, outputPath?: string) {
    super();
    this.workspace = workspace;
    this.rulesPath = rulesPath;
    this.outputPath = outputPath;
  }

  /**
   * options.initialScan (default true) sweeps the workspace at start.
   * Pass false when embedding the daemon in a latency-sensitive host
   * (e.g. the OpenCode plugin): the sweep shell-runs semgrep synchronously
   * per file and would freeze the host process on large repos.
   */
  start(options?: { initialScan?: boolean }): void {
    this.watcher = fs.watch(
      this.workspace,
      { recursive: true },
      (_event, filename) => {
        if (!filename) return;
        const fullPath = path.join(this.workspace, filename);
        if (shouldIgnorePath(fullPath)) return;
        if (!SCANNABLE_EXTENSIONS.has(path.extname(fullPath))) return;

        // Debounce — wait 300ms after last write before scanning
        const existing = this.debounceTimers.get(fullPath);
        if (existing) clearTimeout(existing);

        this.debounceTimers.set(
          fullPath,
          setTimeout(() => {
            this.debounceTimers.delete(fullPath);
            if (fs.existsSync(fullPath)) this.scan(fullPath);
          }, 300)
        );
      }
    );

    this.emit("ready");

    // Initial scan of workspace (async — yields so the session stays responsive)
    if (options?.initialScan !== false) void this.scanWorkspace();
  }

  stop(): void {
    this.watcher?.close();
    for (const timer of this.debounceTimers.values()) clearTimeout(timer);
  }

  // ── File scanner ────────────────────────────────────────────────────────────

  scan(filePath: string): ScanResult {
    const result = scanFile(filePath, this.rulesPath);
    this.results.set(result.file, result);
    this.flushResults();
    this.emit("scan", result);
    return result;
  }

  // ── Workspace scan ──────────────────────────────────────────────────────────

  private async scanWorkspace(): Promise<void> {
    const files = collectScannableFiles(this.workspace);
    for (let i = 0; i < files.length; i++) {
      this.scan(files[i]);
      // Yield every 5 files — semgrep is synchronous, this keeps signals
      // and watch events flowing on large repos.
      if (i % 5 === 4) await new Promise((r) => setImmediate(r));
    }
    this.emit("initial-scan-complete");
  }

  // ── Staged files scanner (called by git pre-commit hook) ────────────────────

  scanStaged(): { blocked: boolean; findings: SecretFinding[] } {
    const allFindings: SecretFinding[] = [];
    for (const file of getStagedFiles(this.workspace)) {
      const content = fs.readFileSync(file, "utf-8");
      allFindings.push(...detectSecretsInContent(content, file));
    }
    return { blocked: allFindings.length > 0, findings: allFindings };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  private flushResults(): void {
    if (!this.outputPath) return;
    const all = Object.fromEntries(this.results.entries());
    fs.writeFileSync(this.outputPath, JSON.stringify(all, null, 2));
  }

  getAllFindings(): Finding[] {
    const all: Finding[] = [];
    for (const result of this.results.values()) {
      all.push(...result.findings);
    }
    return all;
  }
}
