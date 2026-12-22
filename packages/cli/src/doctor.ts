import { spawnSync } from "child_process";

/**
 * Startup dependency check.
 *
 * Spectre's write gate is Semgrep + secret scanning. If Semgrep is missing,
 * the gate cannot run — and Spectre must never start in a silently degraded
 * mode where writes look "scanned" but are not (that was the pre-0.2
 * fail-open bug). Fail at launch instead, with install instructions.
 *
 * The binary can be overridden with SPECTRE_SEMGREP_BIN (same contract as
 * the scanner package, used by tests).
 */
export function semgrepAvailable(): boolean {
  const bin = process.env.SPECTRE_SEMGREP_BIN?.trim() || "semgrep";
  const result = spawnSync(bin, ["--version"], { encoding: "utf8" });
  return !result.error && result.status === 0;
}

export function ensureSemgrep(): boolean {
  if (semgrepAvailable()) return true;
  console.error();
  console.error("  Spectre needs Semgrep — its security gate cannot run without it.");
  console.error("  Spectre will not start in a degraded, unscanned mode.");
  console.error();
  console.error("  Install Semgrep, then run spectre again:");
  console.error("    macOS:   brew install semgrep");
  console.error("    Linux:   pipx install semgrep   (or: pip install semgrep)");
  console.error("    Windows: pip install semgrep    (WSL recommended)");
  console.error();
  console.error("  Docs: https://semgrep.dev/docs/getting-started/");
  console.error();
  return false;
}
