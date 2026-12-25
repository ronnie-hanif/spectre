import * as fs from "fs";
import * as path from "path";
import { EventEmitter } from "events";
import type { Finding, ScanResult, Severity } from "@spectre-agent/shared";
import {
  collectScannableFiles,
  detectSecretsInContent,
  getStagedFiles,
  scanFile,
  scanFiles,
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
    // Batched (lean loop 9): one Semgrep run for the whole sweep via
    // scanFiles instead of one spawn per file (~3 s each — a 150-file repo
    // took minutes to become useful in watch mode). Results are recorded
    // and emitted per file, in the same order as the per-file sweep.
    const results = scanFiles(files, this.rulesPath);
    for (const result of results) {
      this.results.set(result.file, result);
      this.emit("scan", result);
    }
    this.flushResults();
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
