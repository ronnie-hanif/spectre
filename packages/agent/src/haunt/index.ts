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
  /** Restrict candidates to these project-relative files (--diff mode). */
  onlyFiles?: string[];
  /** The git ref --diff compared against (recorded on the run). */
  diffRef?: string;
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
    onlyFiles: opts.onlyFiles,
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
    diffRef: opts.diffRef,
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

// ─── M2: investigation orchestration ─────────────────────────────────────────

import type { HauntReport, ProviderId, Revalidation, Verdict } from "@spectre-agent/shared";
import { complete as providerComplete, defaultModelFor, firstConnectedProvider } from "@spectre-agent/providers";
import { investigateCandidate, type CompleteFn } from "./investigator";
import { revalidateFinding } from "./revalidator";
import { buildReport, writeReport } from "./report";

export interface HauntRunOptions extends HauntOptions {
  model?: string;
  provider?: ProviderId;
  /** Resume: a hauntId, or true for the latest unfinished run. */
  resume?: string | true;
  /** Test hook: replace the provider completer. */
  completeFn?: CompleteFn;
  onProgress?: (ev: HauntProgressEvent) => void;
}

export type HauntProgressEvent =
  | { type: "start"; run: HauntRun; pending: number; total: number }
  | { type: "candidate"; candidate: HauntCandidate; verdict: Verdict | null; error?: string; spendUsd: number }
  | { type: "revalidated"; candidate: HauntCandidate; revalidation: Revalidation; spendUsd: number }
  | { type: "capped"; reason: string; spendUsd: number }
  | { type: "report"; report: HauntReport }
  | { type: "done"; run: HauntRun };

export interface HauntRunResult {
  run: HauntRun;
  dir: string;
  verdicts: Verdict[];
  revalidations: Revalidation[];
  report: HauntReport;
  errors: Record<string, string>;
  spendUsd: number;
  capped: boolean;
  capReason?: string;
}

interface LoadedRun {
  run: HauntRun;
  candidates: HauntCandidate[];
  verdicts: Verdict[];
  revalidations: Revalidation[];
  errors: Record<string, string>;
  dir: string;
}

function readJsonl<T>(file: string): T[] {
  try {
    return fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as T);
  } catch {
    return [];
  }
}

export function loadHauntRun(projectDir: string, hauntId: string): LoadedRun | null {
  const dir = hauntDir(projectDir, hauntId);
  try {
    const run = JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8")) as HauntRun;
    const candidates = readJsonl<HauntCandidate>(path.join(dir, "candidates.jsonl"));
    const lines = readJsonl<Verdict & { error?: string }>(path.join(dir, "verdicts.jsonl"));
    const verdicts: Verdict[] = [];
    const errors: Record<string, string> = {};
    const verdicted = new Set<string>();
    for (const l of lines) {
      if (l.error) {
        // An error is retryable state, never terminal: a verdict written
        // later (a resume retry) supersedes it, and an error line can
        // never override a verdict already on disk.
        if (!verdicted.has(l.candidateId)) errors[l.candidateId] = l.error;
      } else {
        verdicts.push(l);
        verdicted.add(l.candidateId);
        delete errors[l.candidateId];
      }
    }
    const revalidations = readJsonl<Revalidation>(path.join(dir, "revalidations.jsonl"));
    return { run, candidates, verdicts, revalidations, errors, dir };
  } catch {
    return null;
  }
}

export function findLatestUnfinishedRun(projectDir: string): string | null {
  const base = path.join(path.resolve(projectDir), ".spectre", "haunts");
  let ids: string[];
  try {
    ids = fs.readdirSync(base);
  } catch {
    return null;
  }
  let best: { id: string; startedAt: string } | null = null;
  for (const id of ids) {
    const loaded = loadHauntRun(projectDir, id);
    if (!loaded || loaded.run.dryRun) continue;
    if (loaded.run.status === "completed") continue;
    // Only verdicts count as done: errored candidates are pending work
    // (resume retries them), so an all-errored run is still unfinished.
    const doneCount = loaded.verdicts.length;
    if (doneCount >= loaded.candidates.length && loaded.candidates.length > 0) continue;
    if (!best || loaded.run.startedAt > best.startedAt) {
      best = { id, startedAt: loaded.run.startedAt };
    }
  }
  return best?.id ?? null;
}

function capsOf(opts: HauntRunOptions) {
  return {
    maxCostUsd: opts.maxCostUsd ?? 10,
    maxCandidates: opts.maxCandidates ?? 200,
    maxDurationMinutes: opts.maxDurationMinutes ?? 30,
    concurrency: opts.concurrency ?? 3,
  };
}

function writeRun(dir: string, run: HauntRun): void {
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify(run, null, 2) + "\n");
}

/**
 * M2 entry point: investigate the candidate queue with read-only agents.
 * Enforces the cost/duration caps against real spend, appends verdicts as
 * they land, and can resume an unfinished run without re-billing completed
 * candidates.
 */
export async function runHaunt(projectDir: string, opts: HauntRunOptions = {}): Promise<HauntRunResult> {
  const root = path.resolve(projectDir);
  let loaded: LoadedRun | null = null;

  if (opts.resume) {
    const id = opts.resume === true ? findLatestUnfinishedRun(root) : opts.resume;
    if (!id) throw new Error("No unfinished Haunt run to resume.");
    loaded = loadHauntRun(root, id);
    if (!loaded) throw new Error(`Haunt run '${id}' not found.`);
  }

  let run: HauntRun;
  let candidates: HauntCandidate[];
  let dir: string;
  const verdicts: Verdict[] = loaded ? [...loaded.verdicts] : [];
  const revalidations: Revalidation[] = loaded ? [...loaded.revalidations] : [];
  const errors: Record<string, string> = loaded ? { ...loaded.errors } : {};
  let spend = loaded?.run.spendUsd ?? 0;

  if (loaded) {
    run = loaded.run;
    candidates = loaded.candidates;
    dir = loaded.dir;
  } else {
    const caps = capsOf(opts);
    const { candidates: found, truncated, filesScanned } = collectCandidates(root, {
      onlyFiles: opts.onlyFiles,
      maxCandidates: caps.maxCandidates,
      includeFindings: opts.includeFindings,
    });
    void filesScanned;
    const bySeverity: Record<Severity, number> = { critical: 0, warning: 0, info: 0 };
    const bySource = { "scanner-finding": 0, "sink-pattern": 0 } as HauntRun["bySource"];
    for (const c of found) {
      bySeverity[c.severity]++;
      bySource[c.source]++;
    }
    run = {
      hauntId: newHauntId(),
      projectDir: root,
      startedAt: new Date().toISOString(),
      dryRun: false,
      diffRef: opts.diffRef,
      caps,
      candidateCount: found.length,
      truncated,
      bySeverity,
      bySource,
      status: "running",
      spendUsd: 0,
      verdictCounts: { confirmed: 0, dismissed: 0, needsHuman: 0, error: 0 },
    };
    candidates = found;
    dir = hauntDir(root, run.hauntId);
    writeHauntState(dir, run, candidates);
  }

  // On resume, explicitly-passed caps override the stored ones (raising the
  // cost cap is how a capped run gets to finish). The queue itself is fixed.
  if (loaded) {
    if (opts.maxCostUsd !== undefined) run.caps.maxCostUsd = opts.maxCostUsd;
    if (opts.maxDurationMinutes !== undefined) run.caps.maxDurationMinutes = opts.maxDurationMinutes;
    if (opts.concurrency !== undefined) run.caps.concurrency = opts.concurrency;
  }

  const provider = opts.provider ?? (run.provider as ProviderId | undefined) ?? firstConnectedProvider();
  if (!provider) {
    throw new Error("No provider connected. Run `spectre` and /connect first — Haunt investigation needs a model.");
  }
  const model = opts.model ?? run.model ?? defaultModelFor(provider);
  run.provider = provider;
  run.model = model;
  run.status = "running";
  writeRun(dir, run);

  const complete = opts.completeFn ?? (providerComplete as CompleteFn);
  // Only real verdicts complete a candidate. Errored candidates stay
  // pending so a RESUMED run retries them (RSI round 1 left 11 errors
  // permanently uninvestigated). The pending set is computed once here,
  // so an error mid-run never re-queues within the same run.
  const completedIds = new Set(verdicts.map((v) => v.candidateId));
  const pending = candidates.filter((c) => !completedIds.has(c.id));
  opts.onProgress?.({ type: "start", run, pending: pending.length, total: candidates.length });

  const startedMs = Date.now();
  let capped = false;
  let capReason: string | undefined;
  let idx = 0;

  const counts = () => {
    const c = { confirmed: 0, dismissed: 0, needsHuman: 0, error: Object.keys(errors).length };
    for (const v of verdicts) {
      if (v.outcome === "confirmed") c.confirmed++;
      else if (v.outcome === "dismissed") c.dismissed++;
      else c.needsHuman++;
    }
    return c;
  };

  const worker = async () => {
    while (true) {
      if (capped) return;
      if (spend >= run.caps.maxCostUsd) {
        capped = true;
        capReason = `cost cap $${run.caps.maxCostUsd} reached`;
        return;
      }
      if ((Date.now() - startedMs) / 60_000 >= run.caps.maxDurationMinutes) {
        capped = true;
        capReason = `duration cap ${run.caps.maxDurationMinutes}m reached`;
        return;
      }
      const candidate = pending[idx++];
      if (!candidate) return;
      // A completer/provider throw (429 after retries, network, auth) is
      // THIS candidate's error — never a dead run. The queue continues and
      // the report counts it; resume can retry errored candidates later.
      const result = await investigateCandidate(candidate, {
        projectDir: root,
        model,
        provider,
        complete,
      }).catch((err: any) => ({
        verdict: null,
        error: `investigator crashed: ${err?.message ?? String(err)}`,
        costUsd: 0,
      }));
      spend += result.costUsd;
      if (result.verdict) {
        const stamped = { ...result.verdict, costUsd: result.costUsd };
        verdicts.push(stamped);
        // A successful retry clears the stale error from a previous run,
        // so counts and the report never double-count the candidate.
        delete errors[candidate.id];
        fs.appendFileSync(path.join(dir, "verdicts.jsonl"), JSON.stringify(stamped) + "\n");
        opts.onProgress?.({ type: "candidate", candidate, verdict: stamped, spendUsd: spend });
      } else {
        errors[candidate.id] = result.error ?? "unknown investigator error";
        fs.appendFileSync(
          path.join(dir, "verdicts.jsonl"),
          JSON.stringify({ candidateId: candidate.id, error: errors[candidate.id], costUsd: result.costUsd }) + "\n"
        );
        opts.onProgress?.({ type: "candidate", candidate, verdict: null, error: errors[candidate.id], spendUsd: spend });
      }
      run.spendUsd = spend;
      run.verdictCounts = counts();
      writeRun(dir, run);
    }
  };

  const workerCount = Math.max(1, Math.min(run.caps.concurrency, pending.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  // ─── M3: revalidate every confirmed verdict (fresh context) ──────────────
  // Same caps, same spend pool. Confirmed findings that don't get a
  // revalidation (cap) stay "unverified" in the report — never silently
  // promoted. Already-revalidated findings (resume) are not re-billed.
  const revalCounts = () => {
    const c = { survived: 0, refuted: 0, uncertain: 0 };
    for (const r of revalidations) c[r.outcome]++;
    return c;
  };
  {
    const candidateById = new Map(candidates.map((c) => [c.id, c]));
    const already = new Set(revalidations.map((r) => r.candidateId));
    const todoReval = verdicts.filter(
      (v) => v.outcome === "confirmed" && !already.has(v.candidateId)
    );
    let rIdx = 0;
    const revalWorker = async () => {
      while (true) {
        if (capped) return;
        if (spend >= run.caps.maxCostUsd) {
          capped = true;
          capReason = `cost cap $${run.caps.maxCostUsd} reached`;
          return;
        }
        if ((Date.now() - startedMs) / 60_000 >= run.caps.maxDurationMinutes) {
          capped = true;
          capReason = `duration cap ${run.caps.maxDurationMinutes}m reached`;
          return;
        }
        const verdict = todoReval[rIdx++];
        if (!verdict) return;
        const candidate = candidateById.get(verdict.candidateId);
        if (!candidate) continue;
        const outcome = await revalidateFinding(candidate, verdict, {
          projectDir: root,
          model,
          provider,
          complete,
        }).catch(() => null);
        if (!outcome) continue; // stays unverified in the report — honest, not promoted
        const { revalidation, costUsd } = outcome;
        spend += costUsd;
        revalidations.push(revalidation);
        fs.appendFileSync(
          path.join(dir, "revalidations.jsonl"),
          JSON.stringify(revalidation) + "\n"
        );
        run.spendUsd = spend;
        run.revalidationCounts = revalCounts();
        writeRun(dir, run);
        opts.onProgress?.({ type: "revalidated", candidate, revalidation, spendUsd: spend });
      }
    };
    const rWorkers = Math.max(1, Math.min(run.caps.concurrency, todoReval.length || 1));
    if (todoReval.length) {
      await Promise.all(Array.from({ length: rWorkers }, () => revalWorker()));
    }
  }

  if (capped) {
    run.status = "capped";
    opts.onProgress?.({ type: "capped", reason: capReason!, spendUsd: spend });
  } else {
    run.status = "completed";
    run.finishedAt = new Date().toISOString();
  }
  run.spendUsd = spend;
  run.verdictCounts = counts();
  run.revalidationCounts = revalCounts();
  writeRun(dir, run);

  // ─── M3: report (findings.json + report.md) ──────────────────────────────
  const report = buildReport({ run, candidates, verdicts, revalidations, errors, spendUsd: spend });
  writeReport(dir, report, run);
  opts.onProgress?.({ type: "report", report });
  opts.onProgress?.({ type: "done", run });

  return { run, dir, verdicts, revalidations, report, errors, spendUsd: spend, capped, capReason };
}

/** Latest finished report on disk for a project (for --fix-prompts). */
export function loadLatestReport(
  projectDir: string
): { report: HauntReport; dir: string } | null {
  const base = path.join(path.resolve(projectDir), ".spectre", "haunts");
  let ids: string[];
  try {
    ids = fs.readdirSync(base);
  } catch {
    return null;
  }
  let best: { report: HauntReport; dir: string } | null = null;
  for (const id of ids) {
    const dir = path.join(base, id);
    try {
      const report = JSON.parse(fs.readFileSync(path.join(dir, "findings.json"), "utf8")) as HauntReport;
      if (!best || report.generatedAt > best.report.generatedAt) best = { report, dir };
    } catch {
      continue;
    }
  }
  return best;
}

export { buildFixPrompts, writeFixPrompts } from "./fix-prompts";
