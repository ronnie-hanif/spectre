import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { defaultRulesDir, collectScannableFiles, scanTarget } from "@spectre-agent/scanner";
import { SpectreRulesLoader } from "@spectre-agent/rules";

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
  /** True only when scan has 0 criticals AND typecheck ran successfully. */
  ok: boolean;
  /** True when typecheck could not run (missing command) — Done is not available. */
  incomplete?: boolean;
  summary: string;
  checkedAt: string;
}

function detectTypecheckCommand(projectDir: string): string | null {
  const pkgPath = path.join(projectDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const scripts = pkg.scripts ?? {};
      if (scripts.typecheck) return "npm run typecheck";
      if (scripts["type-check"]) return "npm run type-check";
      if (fs.existsSync(path.join(projectDir, "pnpm-lock.yaml")) && scripts.typecheck) {
        return "pnpm typecheck";
      }
      if (fs.existsSync(path.join(projectDir, "pnpm-workspace.yaml"))) {
        if (scripts.typecheck) return "pnpm typecheck";
      }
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
  // One Semgrep run over the whole target (scanTarget) — not one per file.
  const raw = scanTarget(root, defaultRulesDir());
  const loader = new SpectreRulesLoader(projectDir);
  loader.load();
  const { active } = loader.applyToFindings(raw);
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
      ok: false,
      command: null,
      summary: "typecheck: VERIFY INCOMPLETE (no detected command)",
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

function verifyHeadline(scanOk: boolean, typecheck: VerifyEvidence["typecheck"]): {
  ok: boolean;
  incomplete: boolean;
  headline: string;
} {
  const incomplete = !typecheck.ran && !typecheck.ok;
  const ok = scanOk && typecheck.ok;
  const headline = incomplete
    ? "VERIFY INCOMPLETE"
    : ok
      ? "VERIFY PASS"
      : "VERIFY FAIL";
  return { ok, incomplete, headline };
}

/** Deterministic verify gate: scan + typecheck. Completion requires evidence.ok. */
export function runVerify(projectDir: string, opts: { target?: string } = {}): VerifyEvidence {
  let scan: VerifyEvidence["scan"];
  try {
    scan = runScanEvidence(projectDir, opts.target);
  } catch (err: any) {
    const raw = err?.message ?? String(err);
    const msg = /semgrep/i.test(raw) ? raw : `Semgrep scan failed: ${raw}`;
    scan = {
      ran: true,
      critical: 0,
      warning: 0,
      info: 0,
      ok: false,
      summary: `scan: FAIL-CLOSED — ${msg}`,
    };
  }
  const typecheck = runTypecheckEvidence(projectDir);
  const { ok, incomplete, headline } = verifyHeadline(scan.ok, typecheck);
  const summary = [headline, scan.summary, typecheck.summary].join("\n");
  return {
    scan,
    typecheck,
    ok,
    incomplete,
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
      : v.incomplete
        ? "VERIFY INCOMPLETE — Done is not available. Add a real typecheck command (or fix detection), then /finish again."
        : "You MUST NOT claim the work is done. Fix critical scan findings and/or typecheck failures, then ask the user to /finish again.",
  ].join("\n");
}

/** Detect a completion/"Done" claim in assistant text. */
export function looksLikeDoneClaim(content: string): boolean {
  const t = content.trim();
  if (!t) return false;
  if (/^#{1,3}\s*done\b/im.test(t)) return true;
  if (/\bdone report\b/i.test(t)) return true;
  if (/\b(work is complete|implementation is complete|task is complete)\b/i.test(t)) return true;
  if (/\ball tasks (are )?completed\b/i.test(t)) return true;
  if (/^\s*done[.!]?\s*$/im.test(t)) return true;
  if (/\bVERIFY PASS\b/.test(t) && /\bdone\b/i.test(t)) return true;
  return false;
}

/**
 * Mechanically block Done claims when verify is red/incomplete.
 * Overrides completion output with verify evidence — does not rely on the prompt.
 */
export function enforceDoneClaim(
  content: string,
  lastVerify: VerifyEvidence | undefined | null
): { content: string; blocked: boolean } {
  if (!looksLikeDoneClaim(content)) {
    return { content, blocked: false };
  }
  if (lastVerify?.ok) {
    return { content, blocked: false };
  }
  const evidence = lastVerify
    ? formatVerifyForPrompt(lastVerify)
    : [
        "## Verification evidence (harness-enforced)",
        "VERIFY INCOMPLETE — no /finish evidence on record.",
        "",
        "Done is not available until /finish reports VERIFY PASS.",
      ].join("\n");
  return {
    blocked: true,
    content:
      "Done claim blocked by harness (verify is not PASS).\n\n" +
      evidence +
      "\n\n(Original Done-claim assistant text was suppressed.)",
  };
}
