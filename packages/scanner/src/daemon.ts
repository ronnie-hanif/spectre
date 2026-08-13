import * as fs from "fs";
import * as path from "path";
import { EventEmitter } from "events";
import type { Finding, ScanResult, Severity } from "@spectre/shared";
import {
  collectScannableFiles,
  detectSecretsInContent,
  getStagedFiles,
  scanFile,
  SCANNABLE_EXTENSIONS,
  type SecretFinding,
} from "./scan";

// Re-exported for existing import sites
export type { Finding, ScanResult, Severity, SecretFinding };

// ─── Scanner daemon ───────────────────────────────────────────────────────────

export class ScannerDaemon extends EventEmitter {
  private workspace: string;
  private rulesPath: string;
  private outputPath: string;
  private results: Map<string, ScanResult> = new Map();
  private watcher: fs.FSWatcher | null = null;
  private debounceTimers: Map<string, NodeJS.Timeout> = new Map();
  private ready = false;

  constructor(workspace: string, rulesPath: string, outputPath: string) {
    super();
    this.workspace = workspace;
    this.rulesPath = rulesPath;
    this.outputPath = outputPath;
  }

  start(): void {
    this.watcher = fs.watch(
      this.workspace,
      { recursive: true },
      (event, filename) => {
        if (!filename) return;
        const fullPath = path.join(this.workspace, filename);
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

    // Initial scan of workspace
    this.scanWorkspace();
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

  private scanWorkspace(): void {
    for (const file of collectScannableFiles(this.workspace)) {
      this.scan(file);
    }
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
