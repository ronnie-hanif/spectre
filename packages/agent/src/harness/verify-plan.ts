import * as fs from "fs";
import * as path from "path";
import { runTypecheckEvidence, runVerify, type VerifyEvidence } from "./verify";
import { defaultRulesDir, scanFiles } from "@spectre-agent/scanner";
import { SpectreRulesLoader } from "@spectre-agent/rules";

export interface VerifyPlan {
  mode: "changed" | "full";
  scanFiles: string[];
  runTypecheck: boolean;
  runTests: boolean;
  reason: string;
}

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php)$/i;
const LOCK_OR_PKG = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.toml|go\.mod)$/i;
const AUTH_SENSITIVE = /(^|\/)(auth|security|permission)/i;

/** Plan verification steps from changed files (cheap path). */
export function planVerification(
  changedFiles: string[],
  opts: { full?: boolean } = {}
): VerifyPlan {
  if (opts.full || changedFiles.length === 0) {
    return {
      mode: "full",
      scanFiles: [],
      runTypecheck: true,
      runTests: false,
      reason: opts.full ? "explicit --full" : "no changed-file list — full verify",
    };
  }

  const code = changedFiles.filter((f) => CODE_EXT.test(f));
  const needsTypecheck =
    code.length > 0 || changedFiles.some((f) => LOCK_OR_PKG.test(f));
  const scanTargets = changedFiles.filter(
    (f) => CODE_EXT.test(f) || AUTH_SENSITIVE.test(f) || LOCK_OR_PKG.test(f)
  );

  return {
    mode: "changed",
    scanFiles: scanTargets,
    runTypecheck: needsTypecheck,
    runTests: false,
    reason: `changed-file plan (${changedFiles.length} file(s))`,
  };
}

/**
 * Run optimized or full verification.
 * Never reports Done-eligible ok unless the selected path passes.
 */
export function runPlannedVerify(
  projectDir: string,
  plan: VerifyPlan
): VerifyEvidence {
  if (plan.mode === "full" || plan.scanFiles.length === 0) {
    return runVerify(projectDir);
  }

  const abs = plan.scanFiles.map((f) =>
    path.isAbsolute(f) ? f : path.join(projectDir, f)
  );
  const existing = abs.filter((f) => {
    try {
      return fs.existsSync(f);
    } catch {
      return false;
    }
  });

  let scan: VerifyEvidence["scan"];
  if (existing.length === 0) {
    scan = {
      ran: true,
      critical: 0,
      warning: 0,
      info: 0,
      ok: true,
      summary: "scan: no scannable changed files",
    };
  } else {
    const results = scanFiles(existing, defaultRulesDir());
    const raw = results.flatMap((r) => r.findings);
    const loader = new SpectreRulesLoader(projectDir);
    loader.load();
    const { active } = loader.applyToFindings(raw);
    const critical = active.filter((f) => f.severity === "critical").length;
    const warning = active.filter((f) => f.severity === "warning").length;
    const info = active.filter((f) => f.severity === "info").length;
    scan = {
      ran: true,
      critical,
      warning,
      info,
      ok: critical === 0,
      summary: `scan (changed): ${critical} critical · ${warning} warning · ${info} info (${existing.length} files)`,
    };
  }

  const typecheck = plan.runTypecheck
    ? runTypecheckEvidence(projectDir)
    : {
        ran: false,
        ok: true,
        command: null,
        summary: "typecheck: skipped (not required for changed files)",
      };

  const incomplete = plan.runTypecheck && !typecheck.ran && !typecheck.ok;
  const ok = scan.ok && typecheck.ok;
  const headline = incomplete
    ? "VERIFY INCOMPLETE"
    : ok
      ? "VERIFY PASS"
      : "VERIFY FAIL";
  return {
    scan,
    typecheck,
    ok,
    incomplete,
    summary: [headline, scan.summary, typecheck.summary, `plan: ${plan.reason}`].join("\n"),
    checkedAt: new Date().toISOString(),
  };
}
