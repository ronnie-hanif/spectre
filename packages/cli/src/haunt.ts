import * as path from "path";
import { execFileSync } from "child_process";
import { runHauntDryRun, runHaunt, loadLatestReport, writeFixPrompts } from "@spectre-agent/agent";

// ─── spectre haunt (HAUNT.md) ────────────────────────────────────────────────
// M1: --dry-run builds the candidate queue with zero model calls.
// M2: a full run investigates the queue with read-only agents under hard
// caps; --resume continues the latest unfinished run without re-billing
// completed candidates.
// M3: confirmed findings are revalidated by a fresh-context sceptic, and
// every run ends with findings.json + a traffic-light report.md.

export interface HauntCommandOptions {
  dryRun?: boolean;
  /** --diff [ref]: restrict candidates to files changed vs the ref (default "main"). */
  diff?: string | true;
  /** --fix-prompts: export fix prompts (latest run; with --resume, finish it first). */
  fixPrompts?: boolean;
  maxCandidates?: number;
  maxCostUsd?: number;
  maxDurationMinutes?: number;
  concurrency?: number;
  model?: string;
  resume?: boolean;
}

export async function runHauntCommand(target: string, opts: HauntCommandOptions): Promise<number> {
  const projectDir = path.resolve(target);

  // --fix-prompts on its own: export from the latest report, no model calls.
  if (opts.fixPrompts && !opts.resume && !opts.dryRun) {
    const latest = loadLatestReport(projectDir);
    if (!latest) {
      console.error("  No Haunt report found — run `spectre haunt` first, then --fix-prompts.");
      return 2;
    }
    const file = writeFixPrompts(latest.dir, latest.report);
    const n = latest.report.confirmed.length + latest.report.unverified.length;
    console.log(`  Fix prompts: ${n} finding(s) → ${path.relative(process.cwd(), file)}`);
    return 0;
  }

  // --diff: candidate scope = files changed vs the ref (+ untracked files).
  let onlyFiles: string[] | undefined;
  let diffRef: string | undefined;
  if (opts.diff !== undefined) {
    diffRef = typeof opts.diff === "string" ? opts.diff : "main";
    try {
      const git = (args: string[]) =>
        execFileSync("git", ["-C", projectDir, ...args], { encoding: "utf8" });
      const tracked = git(["diff", "--name-only", diffRef]).split("\n");
      const untracked = git(["ls-files", "--others", "--exclude-standard"]).split("\n");
      onlyFiles = [...new Set([...tracked, ...untracked].map((x) => x.trim()).filter(Boolean))];
    } catch {
      console.error(`  --diff needs a git repository and a valid ref (got '${diffRef}').`);
      return 2;
    }
    console.log(`  --diff vs ${diffRef}: ${onlyFiles.length} changed file(s) in scope`);
  }

  if (opts.dryRun) {
    const { run, candidates, dir, filesScanned } = runHauntDryRun(projectDir, {
      maxCandidates: opts.maxCandidates,
      maxCostUsd: opts.maxCostUsd,
      onlyFiles,
      diffRef,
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
    console.log("  No model calls were made.");
    console.log();
    return 0;
  }

  try {
    const result = await runHaunt(projectDir, {
      onlyFiles,
      diffRef,
      maxCandidates: opts.maxCandidates,
      maxCostUsd: opts.maxCostUsd,
      maxDurationMinutes: opts.maxDurationMinutes,
      concurrency: opts.concurrency,
      model: opts.model,
      resume: opts.resume ? true : undefined,
      onProgress: (ev) => {
        if (ev.type === "start") {
          console.log();
          console.log(`  👻 Haunt — ${ev.run.hauntId}`);
          console.log(
            `  ${ev.pending} candidates to investigate (${ev.total} total) · caps: $${ev.run.caps.maxCostUsd} · ${ev.run.caps.maxDurationMinutes}m · concurrency ${ev.run.caps.concurrency}`
          );
          console.log(`  model: ${ev.run.model} (${ev.run.provider}) · investigators are read-only`);
          console.log();
        } else if (ev.type === "candidate") {
          const c = ev.candidate;
          if (ev.verdict) {
            const v = ev.verdict;
            const tag =
              v.outcome === "confirmed" ? `CONFIRMED [${v.severity}] ${v.category}` :
              v.outcome === "dismissed" ? `dismissed (${v.dismissalReason})` : "needs-human";
            console.log(`  ${c.file}:${c.line} → ${tag} · spend $${ev.spendUsd.toFixed(4)}`);
          } else {
            console.log(`  ${c.file}:${c.line} → error: ${ev.error} · spend $${ev.spendUsd.toFixed(4)}`);
          }
        } else if (ev.type === "revalidated") {
          const tag = ev.revalidation.outcome === "survived" ? "survived re-check ✓" :
            ev.revalidation.outcome === "refuted" ? "REFUTED on re-check" : "re-check uncertain";
          console.log(`  ${ev.candidate.file}:${ev.candidate.line} → ${tag} · spend $${ev.spendUsd.toFixed(4)}`);
        } else if (ev.type === "capped") {
          console.log();
          console.log(`  ⛔ Cap hit: ${ev.reason}. Partial results are saved — resume with:`);
          console.log(`     spectre haunt --resume`);
        }
      },
    });

    const counts = result.run.verdictCounts ?? { confirmed: 0, dismissed: 0, needsHuman: 0, error: 0 };
    console.log();
    console.log(`  Haunt ${result.run.status} — ${result.run.hauntId}`);
    console.log(
      `  confirmed ${counts.confirmed} · dismissed ${counts.dismissed} · needs-human ${counts.needsHuman} · errors ${counts.error}`
    );
    console.log(`  spend: $${result.spendUsd.toFixed(4)} of $${result.run.caps.maxCostUsd} cap`);
    const light =
      result.report.trafficLight === "safe" ? "🟢 Safe to share" :
      result.report.trafficLight === "serious" ? "🔴 Serious problems" : "🟡 Fix before sharing";
    console.log(`  Verdict: ${light} — confirmed ${result.report.confirmed.length} · unverified ${result.report.unverified.length} · needs-human ${result.report.needsHuman.length} · refuted ${result.report.refuted.length}`);
    console.log(`  Report: ${path.relative(process.cwd(), path.join(result.dir, "report.md"))}`);
    if (opts.fixPrompts) {
      const file = writeFixPrompts(result.dir, result.report);
      console.log(`  Fix prompts: ${path.relative(process.cwd(), file)}`);
    }
    console.log(`  State: ${path.relative(process.cwd(), result.dir) || result.dir}`);
    console.log();
    return 0;
  } catch (err: any) {
    console.error(`  spectre haunt failed: ${err.message}`);
    return 2;
  }
}
