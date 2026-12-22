import * as fs from "fs";
import * as path from "path";
import type { HauntCandidate, HauntRun, Severity } from "@spectre-agent/shared";
import { collectCandidates } from "@spectre-agent/scanner";

// ─── Haunt orchestrator (HAUNT.md) ───────────────────────────────────────────
// M1: candidate generation + on-disk run state + dry-run. No model calls live
// in this module — investigation (M2) and revalidation (M3) plug into the
// queue this creates. State is append-only JSONL under .spectre/haunts/<id>/,
// following the .spectre/runs/ ledger conventions.

export interface HauntOptions {
  maxCostUsd?: number;
  maxCandidates?: number;
  maxDurationMinutes?: number;
  concurrency?: number;
  /** Test hook: skip the Semgrep-backed scan (sink patterns only). */
  includeFindings?: boolean;
}

export function newHauntId(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6);
  return `haunt-${stamp}-${rand}`;
}

export function hauntDir(projectDir: string, hauntId: string): string {
  return path.join(projectDir, ".spectre", "haunts", hauntId);
}

export function writeHauntState(dir: string, run: HauntRun, candidates: HauntCandidate[]): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify(run, null, 2) + "\n");
  const jsonl = candidates.map((c) => JSON.stringify(c)).join("\n");
  fs.writeFileSync(path.join(dir, "candidates.jsonl"), jsonl ? jsonl + "\n" : "");
}

export interface HauntDryRunResult {
  run: HauntRun;
  candidates: HauntCandidate[];
  dir: string;
  filesScanned: number;
}

/** M1 entry point: build the candidate queue and persist run state. Zero model calls. */
export function runHauntDryRun(projectDir: string, opts: HauntOptions = {}): HauntDryRunResult {
  const caps = {
    maxCostUsd: opts.maxCostUsd ?? 10,
    maxCandidates: opts.maxCandidates ?? 200,
    maxDurationMinutes: opts.maxDurationMinutes ?? 30,
    concurrency: opts.concurrency ?? 3,
  };
  const { candidates, truncated, filesScanned } = collectCandidates(projectDir, {
    maxCandidates: caps.maxCandidates,
    includeFindings: opts.includeFindings,
  });

  const bySeverity: Record<Severity, number> = { critical: 0, warning: 0, info: 0 };
  const bySource = { "scanner-finding": 0, "sink-pattern": 0 } as HauntRun["bySource"];
  for (const c of candidates) {
    bySeverity[c.severity]++;
    bySource[c.source]++;
  }

  const run: HauntRun = {
    hauntId: newHauntId(),
    projectDir: path.resolve(projectDir),
    startedAt: new Date().toISOString(),
    dryRun: true,
    caps,
    candidateCount: candidates.length,
    truncated,
    bySeverity,
    bySource,
  };
  const dir = hauntDir(projectDir, run.hauntId);
  writeHauntState(dir, run, candidates);
  return { run, candidates, dir, filesScanned };
}
