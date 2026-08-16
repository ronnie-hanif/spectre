import * as path from "path";
import * as fs from "fs";
import chalk from "chalk";
import type { Finding, ScanResult, Severity } from "@spectre/shared";
import {
  collectScannableFiles,
  defaultRulesDir,
  getStagedFiles,
  scanFile,
  scanFiles,
} from "@spectre/scanner";
import { SpectreRulesLoader } from "@spectre/rules";

// ─── spectre scan <path> ──────────────────────────────────────────────────────
// Spec §6.1: Semgrep rules + secret detector. Prints findings, exits 1 when
// any finding is at/above the block threshold (.spectrerules blockOn,
// default critical). Spec §6.3: --staged limits to git-staged files.
// PR bot: --files / --format json / --output for machine-readable results.

export interface ScanOptions {
  staged?: boolean;
  blockOn?: Severity;
  quiet?: boolean;
  /** Path to a newline-separated list of files to scan (PR bot) */
  filesList?: string;
  /** text (default) or json */
  format?: "text" | "json";
  /** Write JSON results here when format=json (also prints to stdout if unset) */
  output?: string;
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

const SEVERITY_COLOR: Record<Severity, (s: string) => string> = {
  critical: chalk.red,
  warning: chalk.yellow,
  info: chalk.dim,
};

export async function runScan(targetPath: string = ".", opts: ScanOptions = {}): Promise<number> {
  const projectDir = path.resolve(targetPath);
  const format = opts.format ?? "text";

  // ── Collect files ──────────────────────────────────────────────────────────
  let files: string[] | null = null;
  if (opts.filesList) {
    const listPath = path.resolve(opts.filesList);
    if (!fs.existsSync(listPath)) {
      console.error(`  spectre scan: files list not found: ${listPath}`);
      return 2;
    }
    files = fs
      .readFileSync(listPath, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((f) => (path.isAbsolute(f) ? f : path.resolve(process.cwd(), f)))
      .filter((f) => fs.existsSync(f));
  } else if (opts.staged) {
    files = getStagedFiles(projectDir);
  }

  const fileCount =
    files?.length ?? collectScannableFiles(projectDir).length;

  if ((opts.staged || opts.filesList) && fileCount === 0) {
    if (format === "json") {
      writeJsonOutput({}, opts);
    } else if (!opts.quiet) {
      console.log(chalk.dim("  No files to scan."));
      console.log(chalk.green("  ✓ spectre: clean"));
    }
    return 0;
  }

  if (fileCount === 0) {
    if (format === "json") {
      writeJsonOutput({}, opts);
    } else {
      console.log(chalk.dim(`  No scannable files under ${projectDir}`));
    }
    return 0;
  }

  // ── Load project policy ────────────────────────────────────────────────────
  const rulesLoader = new SpectreRulesLoader(projectDir);
  rulesLoader.load();
  const blockOn: Severity = opts.blockOn ?? rulesLoader.get().blockOn ?? "critical";

  // ── Scan ───────────────────────────────────────────────────────────────────
  const results: ScanResult[] = files
    ? scanFiles(files, defaultRulesDir())
    : [scanFile(projectDir, defaultRulesDir())];

  const scannerError = results.find((r) => r.ok === false);
  if (scannerError && format === "text") {
    console.error(chalk.red(`  ✗ spectre: scanner unavailable`));
    console.error(chalk.dim(`  ${scannerError.error}`));
    return 2;
  }

  const allFindings = results.flatMap((r) => r.findings);
  const { active, suppressed, blocked } = rulesLoader.applyToFindings(allFindings);
  const thresholdBlocked = active.some((f) => severityGte(f.severity, blockOn));

  if (format === "json") {
    // PR bot expects { [filePath]: ScanResult-like }
    const byFile: Record<string, ScanResult> = {};
    for (const r of results) {
      const key = path.relative(process.cwd(), r.file) || r.file;
      const fileFindings = active.filter(
        (f) => path.resolve(f.file) === path.resolve(r.file)
      );
      byFile[key] = { ...r, findings: fileFindings };
    }
    // When scanning a directory as one result, expand active findings per file
    if (!files && results.length === 1) {
      const grouped = new Map<string, Finding[]>();
      for (const f of active) {
        const key = path.relative(process.cwd(), f.file) || f.file;
        const arr = grouped.get(key) ?? [];
        arr.push(f);
        grouped.set(key, arr);
      }
      const expanded: Record<string, ScanResult> = {};
      for (const [key, findings] of grouped) {
        expanded[key] = {
          file: path.resolve(process.cwd(), key),
          scannedAt: results[0].scannedAt,
          durationMs: results[0].durationMs,
          findings,
          ok: results[0].ok,
          error: results[0].error,
        };
      }
      writeJsonOutput(Object.keys(expanded).length ? expanded : byFile, opts);
    } else {
      writeJsonOutput(byFile, opts);
    }
    if (scannerError) return 2;
    return thresholdBlocked || (blocked && severityGte(blockOn, "info")) ? 1 : 0;
  }

  // ── Print findings: severity  file:line  title  → fix ─────────────────────
  const sorted = [...active].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.file.localeCompare(b.file) ||
      a.line - b.line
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
    console.log(
      chalk.red(`  ✗ spectre: blocked`) +
        chalk.dim(` — findings at/above "${blockOn}" severity`)
    );
    return 1;
  }

  console.log(
    chalk.green("  ✓ spectre: clean") +
      chalk.dim(` (${fileCount} file${fileCount > 1 ? "s" : ""} scanned)`)
  );
  console.log();
  return 0;
}

function writeJsonOutput(
  byFile: Record<string, ScanResult>,
  opts: ScanOptions
): void {
  const json = JSON.stringify(byFile, null, 2);
  if (opts.output) {
    fs.writeFileSync(path.resolve(opts.output), json, "utf8");
  } else {
    console.log(json);
  }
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
