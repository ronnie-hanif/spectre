import * as path from "path";
import chalk from "chalk";
import type { Finding, Severity } from "@spectre/shared";
import { collectScannableFiles, defaultRulesDir, getStagedFiles, scanFile, scanFiles } from "@spectre/scanner";
import { SpectreRulesLoader } from "@spectre/rules";

// ─── spectre scan <path> ──────────────────────────────────────────────────────
// Spec §6.1: Semgrep rules + secret detector. Prints findings, exits 1 when
// any finding is at/above the block threshold (.spectrerules blockOn,
// default critical). Spec §6.3: --staged limits to git-staged files.

export interface ScanOptions {
  staged?: boolean;
  blockOn?: Severity;
  quiet?: boolean;
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

const SEVERITY_COLOR: Record<Severity, (s: string) => string> = {
  critical: chalk.red,
  warning: chalk.yellow,
  info: chalk.dim,
};

export async function runScan(targetPath: string = ".", opts: ScanOptions = {}): Promise<number> {
  const projectDir = path.resolve(targetPath);

  // ── Collect files ──────────────────────────────────────────────────────────
  // Staged: scan the staged file list directly. Otherwise hand the target to
  // scanFile — directory targets run ONE semgrep process over the tree (with
  // excludes) instead of one process per file (~1s process startup × N files).
  const stagedFiles = opts.staged ? getStagedFiles(projectDir) : null;
  const fileCount = stagedFiles?.length ?? collectScannableFiles(projectDir).length;

  if (opts.staged && fileCount === 0) {
    if (!opts.quiet) console.log(chalk.dim("  No staged files to scan."));
    console.log(chalk.green("  ✓ spectre: clean"));
    return 0;
  }

  if (fileCount === 0) {
    console.log(chalk.dim(`  No scannable files under ${projectDir}`));
    return 0;
  }

  // ── Load project policy ────────────────────────────────────────────────────
  const rulesLoader = new SpectreRulesLoader(projectDir);
  rulesLoader.load();
  const blockOn: Severity = opts.blockOn ?? rulesLoader.get().blockOn ?? "critical";

  // ── Scan ───────────────────────────────────────────────────────────────────
  const results = stagedFiles
    ? scanFiles(stagedFiles, defaultRulesDir())
    : [scanFile(projectDir, defaultRulesDir())];
  const allFindings = results.flatMap((r) => r.findings);
  const { active, suppressed, blocked } = rulesLoader.applyToFindings(allFindings);
  const thresholdBlocked = active.some((f) => severityGte(f.severity, blockOn));

  // ── Print findings: severity  file:line  title  → fix ─────────────────────
  const sorted = [...active].sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.file.localeCompare(b.file) || a.line - b.line
  );
  const cwd = process.cwd();

  console.log();
  for (const f of sorted) {
    const sev = SEVERITY_COLOR[f.severity](f.severity.padEnd(8));
    const rel = path.relative(cwd, f.file);
    const shown = rel.startsWith("..") ? f.file : rel;
    console.log(`  ${sev}  ${chalk.cyan(shown)}:${f.line}  ${f.title}`);
    if (f.fix && f.fix !== "Review and remediate manually") {
      console.log(`            ${chalk.dim("→")} ${chalk.dim(f.fix)}`);
    }
  }

  // ── Summary ────────────────────────────────────────────────────────────────
  const counts = countBySeverity(active);
  console.log();
  console.log(
    "  " +
      [
        counts.critical ? chalk.red(`${counts.critical} critical`) : null,
        counts.warning ? chalk.yellow(`${counts.warning} warning`) : null,
        counts.info ? chalk.dim(`${counts.info} info`) : null,
        suppressed.length ? chalk.dim(`${suppressed.length} suppressed`) : null,
      ]
        .filter(Boolean)
        .join(chalk.dim(" · ")) || "  0 findings"
  );

  if (thresholdBlocked || (blocked && severityGte(blockOn, "info"))) {
    console.log();
    console.log(chalk.red(`  ✗ spectre: blocked`) + chalk.dim(` — findings at/above "${blockOn}" severity`));
    return 1;
  }

  console.log(chalk.green("  ✓ spectre: clean") + chalk.dim(` (${fileCount} file${fileCount > 1 ? "s" : ""} scanned)`));
  console.log();
  return 0;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function severityGte(a: Severity, b: Severity): boolean {
  const order: Record<Severity, number> = { critical: 3, warning: 2, info: 1 };
  return order[a] >= order[b];
}

function countBySeverity(findings: Finding[]): Record<Severity, number> {
  return findings.reduce(
    (acc, f) => ({ ...acc, [f.severity]: acc[f.severity] + 1 }),
    { critical: 0, warning: 0, info: 0 }
  );
}
