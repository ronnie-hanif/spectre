import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { defaultRulesDir, collectScannableFiles, scanFiles } from "@spectre-agent/scanner";
import { applyProjectRules } from "@spectre-agent/rules";

export interface VerifyEvidence {
  scan: {
    ran: boolean;
    critical: number;
    warning: number;
    info: number;
    ok: boolean;
    summary: string;
  };
  typecheck: {
    ran: boolean;
    ok: boolean;
    command: string | null;
    summary: string;
  };
  /** True only when scan has 0 criticals AND typecheck ok (or none available). */
  ok: boolean;
  summary: string;
  checkedAt: string;
}

/** Scanner couldn't run — verification fails rather than reporting clean. */
export function scanFailedEvidence(err: unknown): VerifyEvidence["scan"] {
  const msg = err instanceof Error ? err.message : String(err);
  return { ran: false, critical: 0, warning: 0, info: 0, ok: false, summary: `scan: FAILED — ${msg}` };
}

function detectTypecheckCommand(projectDir: string): string | null {
  const pkgPath = path.join(projectDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const scripts = pkg.scripts ?? {};
      if (scripts.typecheck) return "npm run typecheck";
      if (scripts["type-check"]) return "npm run type-check";
      if (fs.existsSync(path.join(projectDir, "tsconfig.json"))) {
        return "npx tsc --noEmit -p tsconfig.json";
      }
    } catch {
      /* ignore */
    }
  }
  if (fs.existsSync(path.join(projectDir, "Cargo.toml"))) return "cargo check";
  if (fs.existsSync(path.join(projectDir, "go.mod"))) return "go test ./...";
  if (fs.existsSync(path.join(projectDir, "pyproject.toml"))) {
    return "python -m compileall -q .";
  }
  return null;
}

function runScanEvidence(projectDir: string, target?: string): VerifyEvidence["scan"] {
  const root = target ? path.resolve(projectDir, target) : projectDir;
  const files = collectScannableFiles(root).slice(0, 200);
  if (files.length === 0) {
    return {
      ran: true,
      critical: 0,
      warning: 0,
      info: 0,
      ok: true,
      summary: "scan: no scannable files",
    };
  }
  let results;
  try {
    results = scanFiles(files, defaultRulesDir());
  } catch (err) {
    return scanFailedEvidence(err);
  }
  const raw = results.flatMap((r) => r.findings);
  const { active } = applyProjectRules(projectDir, raw);
  const critical = active.filter((f) => f.severity === "critical").length;
  const warning = active.filter((f) => f.severity === "warning").length;
  const info = active.filter((f) => f.severity === "info").length;
  return {
    ran: true,
    critical,
    warning,
    info,
    ok: critical === 0,
    summary: `scan: ${critical} critical · ${warning} warning · ${info} info (${files.length} files)`,
  };
}

export function runTypecheckEvidence(projectDir: string): VerifyEvidence["typecheck"] {
  const command = detectTypecheckCommand(projectDir);
  if (!command) {
    return {
      ran: false,
      ok: true,
      command: null,
      summary: "typecheck: skipped (no detected command)",
    };
  }
  const result = spawnSync(command, {
    cwd: projectDir,
    shell: true,
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 200_000,
    env: process.env,
  });
  const code = result.status ?? 1;
  const tail = ((result.stdout || "") + (result.stderr || "")).trim().slice(-1500);
  return {
    ran: true,
    ok: code === 0,
    command,
    summary:
      code === 0
        ? `typecheck: ok (${command})`
        : `typecheck: FAILED exit ${code} (${command})\n${tail}`,
  };
}

/** Deterministic verify gate: scan + typecheck. Completion requires evidence.ok. */
export function runVerify(projectDir: string, opts: { target?: string } = {}): VerifyEvidence {
  const scan = runScanEvidence(projectDir, opts.target);
  const typecheck = runTypecheckEvidence(projectDir);
  const ok = scan.ok && typecheck.ok;
  const summary = [
    ok ? "VERIFY PASS" : "VERIFY FAIL",
    scan.summary,
    typecheck.summary,
  ].join("\n");
  return {
    scan,
    typecheck,
    ok,
    summary,
    checkedAt: new Date().toISOString(),
  };
}

export function formatVerifyForPrompt(v: VerifyEvidence): string {
  return [
    "## Verification evidence (harness-enforced)",
    v.summary,
    "",
    v.ok
      ? "You MAY claim the work is done. Cite this evidence in the Done report."
      : "You MUST NOT claim the work is done. Fix critical scan findings and/or typecheck failures, then ask the user to /finish again.",
  ].join("\n");
}
