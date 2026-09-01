import * as path from "path";
import chalk from "chalk";
import type { Finding, ScanResult, Severity } from "@spectre-agent/shared";
import { ScannerDaemon, defaultRulesDir } from "@spectre-agent/scanner";
import { SpectreRulesLoader } from "@spectre-agent/rules";

// ─── spectre watch [path] ─────────────────────────────────────────────────────
// Spec §6.6: the "launch Spectre and start working" session. Scans the
// workspace once, then rescans files as they're written — streaming only NEW
// findings. Advisory only: never blocks, no exit-code contract.

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

const SEVERITY_COLOR: Record<Severity, (s: string) => string> = {
  critical: chalk.red,
  warning: chalk.yellow,
  info: chalk.dim,
};

export async function runWatch(targetPath: string = "."): Promise<void> {
  const projectDir = path.resolve(targetPath);
  const loader = new SpectreRulesLoader(projectDir);
  loader.load();
  const policy = loader.get();

  const daemon = new ScannerDaemon(projectDir, defaultRulesDir());
  // Per-file finding keys (rule:line) seen so far — only diffs get printed.
  const seen = new Map<string, Set<string>>();
  let scanEvents = 0;
  let initialDone = false;

  // ── Banner ─────────────────────────────────────────────────────────────────
  console.log();
  console.log(
    "  " + chalk.hex("#1D9E75").bold("spectre watch") +
    chalk.hex("#888780")(` — ${path.basename(projectDir)}`)
  );
  console.log();
  console.log(
    chalk.dim(`  Scanning workspace, then watching every write. Policy: `) +
    chalk.cyan(`blockOn=${policy.blockOn}`) +
    (policy.suppressRules?.length ? chalk.dim(`, ${policy.suppressRules.length} rule(s) suppressed`) : "")
  );
  console.log(chalk.dim("  Ctrl+C to stop."));
  console.log();

  // ── Scan events ────────────────────────────────────────────────────────────
  daemon.on("scan", (result: ScanResult) => {
    scanEvents++;
    const rel = path.relative(projectDir, result.file) || path.basename(result.file);
    const { active } = loader.applyToFindings(result.findings);
    const prev = seen.get(result.file) ?? new Set<string>();
    const curr = new Set(active.map((f) => `${f.rule}:${f.line}`));

    const fresh = active
      .filter((f) => !prev.has(`${f.rule}:${f.line}`))
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.line - b.line);
    seen.set(result.file, curr);

    const hadFindings = prev.size > 0;
    if (fresh.length === 0) {
      // File went clean — but only announce it after the initial sweep,
      // and only if we previously reported findings on it.
      if (initialDone && hadFindings) {
        console.log("  " + chalk.green("✓") + chalk.dim(` ${rel} — clean`));
      }
      return;
    }

    if (initialDone) console.log("  " + chalk.dim(`── ${rel} ──`));
    for (const f of fresh) {
      const sev = SEVERITY_COLOR[f.severity](f.severity.padEnd(8));
      console.log(`  ${sev}  ${chalk.cyan(rel)}:${f.line}  ${f.title}`);
      if (f.fix && f.fix !== "Review and remediate manually") {
        console.log(`            ${chalk.dim("→")} ${chalk.dim(f.fix)}`);
      }
    }
  });

  daemon.on("initial-scan-complete", () => {
    initialDone = true;
    const open = daemon.getAllFindings();
    const { active } = loader.applyToFindings(open);
    const critical = active.filter((f) => f.severity === "critical").length;
    console.log();
    console.log(
      chalk.dim("  initial scan done — ") +
      (active.length === 0
        ? chalk.green("no findings, watching…")
        : `${critical > 0 ? chalk.red(`${critical} critical`) : chalk.yellow(`${active.length} finding(s)`)} open, watching…`)
    );
    console.log();
  });

  // ── Exit summary ───────────────────────────────────────────────────────────
  const shutdown = () => {
    const open = loader.applyToFindings(daemon.getAllFindings()).active;
    console.log();
    console.log(
      chalk.dim(`  session ended — ${scanEvents} scan event(s), `) +
      (open.length === 0 ? chalk.green("0 open findings") : chalk.yellow(`${open.length} open finding(s)`))
    );
    console.log();
    daemon.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  daemon.start();

  // Keep the session alive
  await new Promise(() => {});
}
