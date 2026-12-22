import * as path from "path";
import { runHauntDryRun } from "@spectre-agent/agent";

// ─── spectre haunt (HAUNT.md) ────────────────────────────────────────────────
// M1 ships --dry-run: build the candidate queue, persist state, print the
// list. Investigation (M2) and revalidation (M3) run the queue down.

export interface HauntCommandOptions {
  dryRun?: boolean;
  maxCandidates?: number;
  maxCostUsd?: number;
}

export async function runHaunt(target: string, opts: HauntCommandOptions): Promise<number> {
  const projectDir = path.resolve(target);
  if (!opts.dryRun) {
    console.error("  Haunt investigation arrives in M2 — for now, preview the queue:");
    console.error("    spectre haunt --dry-run");
    return 2;
  }

  const { run, candidates, dir, filesScanned } = runHauntDryRun(projectDir, {
    maxCandidates: opts.maxCandidates,
    maxCostUsd: opts.maxCostUsd,
  });

  console.log();
  console.log(`  👻 Haunt dry run — ${run.hauntId}`);
  console.log(`  ${filesScanned} files scanned → ${run.candidateCount} candidates` +
    (run.truncated ? ` (capped at ${run.caps.maxCandidates})` : ""));
  console.log(`  critical ${run.bySeverity.critical} · warning ${run.bySeverity.warning} · info ${run.bySeverity.info}`);
  console.log(`  sources: ${run.bySource["scanner-finding"]} scanner findings, ${run.bySource["sink-pattern"]} sink patterns`);
  console.log();
  for (const c of candidates.slice(0, 50)) {
    console.log(`  [${c.severity}] ${c.file}:${c.line} — ${c.title} (${c.trigger})`);
  }
  if (candidates.length > 50) console.log(`  … and ${candidates.length - 50} more in candidates.jsonl`);
  console.log();
  console.log(`  State: ${path.relative(process.cwd(), dir) || dir}`);
  console.log("  No model calls were made. Investigation (M2) will work this queue.");
  console.log();
  return 0;
}
