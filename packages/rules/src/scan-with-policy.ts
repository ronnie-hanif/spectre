import * as fs from "fs";
import * as path from "path";
import type { Finding, ScanResult, Severity } from "@spectre/shared";
import { defaultRulesDir, scanFile, scanFiles } from "@spectre/scanner";
import { SpectreRulesLoader } from "./loader";

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

export type PolicyScanTarget =
  | { kind: "path"; path: string }
  | { kind: "files"; files: string[] }
  | { kind: "content"; path: string; content: string };

export interface PolicyScanResult {
  results: ScanResult[];
  active: Finding[];
  suppressed: Finding[];
  /** True when any active finding is at/above project blockOn */
  blocked: boolean;
  blockOn: Severity;
  /** Active findings at/above blockOn */
  blocking: Finding[];
  scannerError?: string;
}

/**
 * Deep module: scan + project `.spectrerules` policy behind one interface.
 * Callers get active/suppressed/blocked without composing scanner + loader.
 */
export function scanWithPolicy(
  projectDir: string,
  target: PolicyScanTarget,
  opts: { rulesDir?: string; blockOn?: Severity } = {}
): PolicyScanResult {
  const rulesDir = opts.rulesDir ?? defaultRulesDir();
  const loader = new SpectreRulesLoader(projectDir);
  loader.load();
  const blockOn: Severity = opts.blockOn ?? loader.get().blockOn ?? "critical";

  let results: ScanResult[];
  let remapTo: string | undefined;

  if (target.kind === "content") {
    const tmpDir = path.join(projectDir, ".spectre-cache", "write-gate");
    fs.mkdirSync(tmpDir, { recursive: true });
    const tmp = path.join(
      tmpDir,
      `gate-${Date.now()}-${path.basename(target.path) || "content"}`
    );
    fs.writeFileSync(tmp, target.content, "utf8");
    try {
      results = scanFiles([tmp], rulesDir);
      remapTo = target.path;
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
    }
  } else if (target.kind === "files") {
    results = target.files.length ? scanFiles(target.files, rulesDir) : [];
  } else {
    results = [scanFile(path.resolve(target.path), rulesDir)];
  }

  const unhealthy = results.find((r) => r.ok === false);
  if (unhealthy) {
    return {
      results,
      active: [],
      suppressed: [],
      blocked: true,
      blockOn,
      blocking: [],
      scannerError:
        unhealthy.error ??
        "scanner unavailable — install Semgrep to enable the write gate",
    };
  }

  let raw = results.flatMap((r) => r.findings);
  if (remapTo) {
    raw = raw.map((f) => ({ ...f, file: remapTo! }));
  }

  const { active, suppressed } = loader.applyToFindings(raw);
  const blocking = active.filter(
    (f) => SEVERITY_RANK[f.severity] <= SEVERITY_RANK[blockOn]
  );

  return {
    results,
    active,
    suppressed,
    blocked: blocking.length > 0,
    blockOn,
    blocking,
    scannerError: undefined,
  };
}
