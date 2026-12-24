import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import type { Finding, ToolName } from "@spectre-agent/shared";
import { defaultRulesDir, scanFile, scanFiles } from "@spectre-agent/scanner";
import { SpectreRulesLoader } from "@spectre-agent/rules";
import type { HarnessState } from "../harness/state";
import { jailPath } from "../harness/path-jail";
import { validatePreWrite } from "../harness/validate-pre";
import { retrieveCached } from "../harness/ccr";
import type { AgentWorkingState } from "../harness/working-state";
import { recordWrite } from "../harness/working-state";
import type { HarnessPerfMetrics } from "../harness/perf";
import { markFirstEdit } from "../harness/perf";
import type { SessionPolicy } from "../harness/session-policy";
import { classifyBash } from "../harness/bash-policy";

const MAX_READ = 200_000;
const MAX_BASH_OUT = 80_000;

export interface ToolContext {
  projectDir: string;
  /** Session provider/model (chat passes these so the haunt tool runs on the session's model). */
  provider?: import("@spectre-agent/shared").ProviderId;
  model?: string;
  harness?: HarnessState;
  workingState?: AgentWorkingState;
  perf?: HarnessPerfMetrics;
  sessionPolicy?: SessionPolicy;
  /**
   * Set by the chat permission layer after the user has already cleared ask/deny.
   * Without this, toolBash treats ask/deny as a hard floor (blocks direct runTool bypass).
   */
  permissionCleared?: boolean;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  /** Set when a write/edit was blocked by the scanner or jail */
  blocked?: boolean;
  findings?: Finding[];
  /** True when read served from post-edit working-state cache */
  fromWriteCache?: boolean;
}

function resolveInProject(projectDir: string, filePath: string): { ok: true; path: string } | ToolResult {
  const jailed = jailPath(projectDir, filePath);
  if (!jailed.ok) {
    return { ok: false, blocked: true, output: jailed.error };
  }
  return { ok: true, path: jailed.absolute };
}

function formatFindings(findings: Finding[]): string {
  return findings
    .map(
      (f) =>
        `- [${f.severity}] ${f.rule} @ ${f.file}:${f.line} — ${f.title}` +
        (f.fix ? `\n  Fix: ${f.fix}` : "")
    )
    .join("\n");
}

/**
 * Incremental write-time scan: proposed content only (+ temp file for Semgrep).
 * Does not scan the whole project. Fail-closed on scanner errors.
 */
export function gateWrite(
  projectDir: string,
  filePath: string,
  content: string,
  opts: { perf?: HarnessPerfMetrics; sessionPolicy?: SessionPolicy } = {}
): { blocked: boolean; findings: Finding[]; active: Finding[]; scannerError?: string } {
  const tmpDir = path.join(projectDir, ".spectre-cache", "write-gate");
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, `gate-${Date.now()}-${path.basename(filePath)}`);
  fs.writeFileSync(tmp, content, "utf8");
  const t0 = Date.now();
  try {
    let results;
    try {
      results = scanFiles([tmp], defaultRulesDir());
    } catch (err: any) {
      const raw = err?.message ?? String(err);
      const msg = /semgrep/i.test(raw) ? raw : `Semgrep scan failed: ${raw}`;
      if (opts.perf) {
        opts.perf.scannerRuns += 1;
        opts.perf.incrementalScans += 1;
        opts.perf.scannerLatencyMs += Date.now() - t0;
      }
      return {
        blocked: true,
        findings: [],
        active: [],
        scannerError: msg,
      };
    }
    const raw = results.flatMap((r) =>
      r.findings.map((f) => ({ ...f, file: filePath }))
    );
    const loader = new SpectreRulesLoader(projectDir);
    loader.load();
    const { active } = loader.applyToFindings(raw);
    const blockOn =
      opts.sessionPolicy?.writePolicy.blockOn ?? loader.get().blockOn ?? "critical";
    const order = { critical: 0, warning: 1, info: 2 } as const;
    const blocked = active.some((f) => order[f.severity] <= order[blockOn]);
    const blocking = active.filter((f) => order[f.severity] <= order[blockOn]);
    if (opts.perf) {
      opts.perf.scannerRuns += 1;
      opts.perf.incrementalScans += 1;
      opts.perf.scannerLatencyMs += Date.now() - t0;
    }
    return { blocked, findings: blocking, active };
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

export function runTool(
  name: ToolName,
  args: Record<string, unknown>,
  ctx: ToolContext
): ToolResult {
  if (name === "haunt") {
    return {
      ok: false,
      output:
        "The haunt tool is asynchronous — it must be invoked via runToolAsync (the chat loop does this).",
    };
  }
  switch (name) {
    case "read":
      return toolRead(String(args.path ?? ""), ctx);
    case "write":
      return toolWrite(String(args.path ?? ""), String(args.content ?? ""), ctx);
    case "edit":
      return toolEdit(
        String(args.path ?? ""),
        String(args.old_string ?? ""),
        String(args.new_string ?? ""),
        ctx
      );
    case "bash":
      return toolBash(String(args.command ?? ""), ctx);
    case "grep":
      return toolGrep(
        String(args.pattern ?? ""),
        args.path ? String(args.path) : undefined,
        args.glob ? String(args.glob) : undefined,
        ctx
      );
    case "glob":
      return toolGlob(String(args.pattern ?? ""), ctx);
    case "scan":
      return toolScan(args.path ? String(args.path) : undefined, ctx);
    case "retrieve":
      return toolRetrieve(String(args.cache_id ?? args.cacheId ?? ""), ctx);
    default:
      return { ok: false, output: `Unknown tool: ${name}` };
  }
}

function toolRetrieve(cacheId: string, ctx: ToolContext): ToolResult {
  if (!cacheId.trim()) {
    return { ok: false, output: "cache_id is required" };
  }
  const runDir = ctx.harness?.ledger?.runDir;
  if (!runDir) {
    return {
      ok: false,
      output: "No active run ledger — CCR retrieve unavailable in this session.",
    };
  }
  const full = retrieveCached(runDir, cacheId.trim());
  if (full === null) {
    return {
      ok: false,
      output: `CCR cache_id '${cacheId}' not found under ${runDir}/tool-cache/`,
    };
  }
  return {
    ok: true,
    output: `CCR retrieve ${cacheId} (${Buffer.byteLength(full, "utf8")} bytes)\n\n${full}`,
  };
}

function formatNumbered(text: string): string {
  const lines = text.split("\n");
  const numbered = lines
    .slice(0, 2000)
    .map((l, i) => `${String(i + 1).padStart(6, " ")}|${l}`)
    .join("\n");
  const truncated = lines.length > 2000 ? `\n… truncated ${lines.length - 2000} more lines` : "";
  return numbered + truncated;
}

function toolRead(filePath: string, ctx: ToolContext): ToolResult {
  const resolved = resolveInProject(ctx.projectDir, filePath);
  if (!("path" in resolved)) return resolved;

  const rel = path.relative(ctx.projectDir, resolved.path).replace(/\\/g, "/") || path.basename(resolved.path);
  if (ctx.perf) ctx.perf.fileReads += 1;
  if (ctx.workingState) ctx.workingState.fileReads += 1;

  // Avoid redundant disk reads when this session already knows the content
  // from a successful write/edit.
  const known = ctx.workingState?.knownFileContents.get(rel);
  if (known !== undefined) {
    if (ctx.perf) ctx.perf.duplicateReads += 1;
    if (ctx.workingState) ctx.workingState.duplicateReads += 1;
    return {
      ok: true,
      fromWriteCache: true,
      output:
        `(session write-cache — no disk re-read)\n` + formatNumbered(known),
    };
  }

  if (!fs.existsSync(resolved.path)) {
    return { ok: false, output: `File not found: ${filePath}` };
  }
  const stat = fs.statSync(resolved.path);
  if (!stat.isFile()) return { ok: false, output: `Not a file: ${filePath}` };
  if (stat.size > MAX_READ) {
    return { ok: false, output: `File too large (${stat.size} bytes). Read a smaller file.` };
  }
  const text = fs.readFileSync(resolved.path, "utf8");
  return { ok: true, output: formatNumbered(text) };
}

function toolWrite(filePath: string, content: string, ctx: ToolContext): ToolResult {
  const harnessBlock = harnessWriteBlock(ctx, filePath);
  if (harnessBlock) return harnessBlock;

  const resolved = resolveInProject(ctx.projectDir, filePath);
  if (!("path" in resolved)) return resolved;

  const gate = gateWrite(ctx.projectDir, filePath, content, {
    perf: ctx.perf,
    sessionPolicy: ctx.sessionPolicy,
  });
  const rel =
    path.relative(ctx.projectDir, resolved.path).replace(/\\/g, "/") ||
    path.basename(resolved.path);

  if (gate.scannerError) {
    if (ctx.workingState) {
      recordWrite(ctx.workingState, rel, content, true);
    }
    return {
      ok: false,
      blocked: true,
      findings: [],
      output:
        `BLOCKED: Semgrep/write scanner unavailable (fail-closed).\n` +
        `WRITE BLOCKED — scanner error: ${gate.scannerError}\n` +
        `Do NOT claim the file was written.`,
    };
  }

  if (gate.blocked) {
    if (ctx.workingState) {
      recordWrite(ctx.workingState, rel, content, true, gate.findings);
    }
    const top = gate.findings[0];
    const compact = top
      ? `BLOCKED: critical ${top.rule} finding`
      : `BLOCKED: security finding at/above block threshold`;
    return {
      ok: false,
      blocked: true,
      findings: gate.findings,
      output:
        `${compact}\n` +
        `WRITE BLOCKED by Spectre security scan (${gate.findings.length} finding(s) at/above block threshold).\n` +
        `Do NOT claim the file was written. Fix the issues and try again.\n` +
        formatFindings(gate.findings),
    };
  }
  fs.mkdirSync(path.dirname(resolved.path), { recursive: true });
  fs.writeFileSync(resolved.path, content, "utf8");
  if (ctx.perf) markFirstEdit(ctx.perf);
  if (ctx.workingState) {
    recordWrite(ctx.workingState, rel, content, false, gate.active);
  }
  const warn =
    gate.active.length > 0
      ? `\nNote: ${gate.active.length} non-blocking finding(s):\n${formatFindings(gate.active)}`
      : "";
  return { ok: true, output: `Wrote ${filePath} (${content.length} bytes).${warn}` };
}

function toolEdit(
  filePath: string,
  oldStr: string,
  newStr: string,
  ctx: ToolContext
): ToolResult {
  const harnessBlock = harnessWriteBlock(ctx, filePath);
  if (harnessBlock) return harnessBlock;

  const resolved = resolveInProject(ctx.projectDir, filePath);
  if (!("path" in resolved)) return resolved;
  if (!fs.existsSync(resolved.path)) {
    return { ok: false, output: `File not found: ${filePath}` };
  }
  const original = fs.readFileSync(resolved.path, "utf8");
  if (!oldStr) return { ok: false, output: "old_string is empty" };
  const count = original.split(oldStr).length - 1;
  if (count === 0) {
    return { ok: false, output: `old_string not found in ${filePath}` };
  }
  if (count > 1) {
    return {
      ok: false,
      output: `old_string matched ${count} times in ${filePath} — provide a more unique string`,
    };
  }
  const next = original.replace(oldStr, newStr);
  const gate = gateWrite(ctx.projectDir, filePath, next, {
    perf: ctx.perf,
    sessionPolicy: ctx.sessionPolicy,
  });
  const rel =
    path.relative(ctx.projectDir, resolved.path).replace(/\\/g, "/") ||
    path.basename(resolved.path);

  if (gate.scannerError) {
    if (ctx.workingState) {
      recordWrite(ctx.workingState, rel, next, true);
    }
    return {
      ok: false,
      blocked: true,
      findings: [],
      output:
        `BLOCKED: Semgrep/write scanner unavailable (fail-closed).\n` +
        `EDIT BLOCKED — scanner error: ${gate.scannerError}\n` +
        `File was NOT modified.`,
    };
  }

  if (gate.blocked) {
    if (ctx.workingState) {
      recordWrite(ctx.workingState, rel, next, true, gate.findings);
    }
    const top = gate.findings[0];
    const compact = top
      ? `BLOCKED: critical ${top.rule} finding`
      : `BLOCKED: security finding at/above block threshold`;
    return {
      ok: false,
      blocked: true,
      findings: gate.findings,
      output:
        `${compact}\n` +
        `EDIT BLOCKED by Spectre security scan (${gate.findings.length} finding(s)).\n` +
        `File was NOT modified. Fix the issues and try again.\n` +
        formatFindings(gate.findings),
    };
  }
  fs.writeFileSync(resolved.path, next, "utf8");
  if (ctx.perf) markFirstEdit(ctx.perf);
  if (ctx.workingState) {
    recordWrite(ctx.workingState, rel, next, false, gate.active);
  }
  return { ok: true, output: `Edited ${filePath}.` };
}

function harnessWriteBlock(ctx: ToolContext, filePath: string): ToolResult | null {
  if (!ctx.harness) return null;

  // Unified validate_pre (path jail + phase + main + scope)
  const pre = validatePreWrite(ctx.projectDir, filePath, ctx.harness);
  if (!pre.ok) {
    ctx.harness.ledger?.record({
      kind: "validate_pre",
      tool: "write",
      detail: filePath,
      decision: "blocked",
      reason: pre.code,
      note: pre.reason?.slice(0, 200),
    });
    return {
      ok: false,
      blocked: true,
      output: pre.reason ?? "VALIDATE_PRE blocked write",
    };
  }
  return null;
}

/**
 * Bash tool floor: classifyBash runs here so direct runTool("bash") cannot
 * bypass chat permissions. Chat sets permissionCleared after ask/allow.
 */
function toolBash(command: string, ctx: ToolContext): ToolResult {
  if (!command.trim()) return { ok: false, output: "Empty command" };

  const preset = ctx.sessionPolicy?.preset ?? "balanced";
  const classification = classifyBash(command, preset);
  if (classification.effect === "deny") {
    return {
      ok: false,
      blocked: true,
      output:
        `BASH BLOCKED (${classification.label}): ${classification.reason}\n` +
        `Command was NOT executed.`,
    };
  }
  if (classification.effect === "ask" && !ctx.permissionCleared) {
    return {
      ok: false,
      blocked: true,
      output:
        `BASH REQUIRES APPROVAL (${classification.label}): ${classification.reason}\n` +
        `Direct runTool("bash") cannot bypass policy — clear via chat permission flow.\n` +
        `Command was NOT executed.`,
    };
  }

  const result = spawnSync(command, {
    cwd: ctx.projectDir,
    shell: true,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: MAX_BASH_OUT,
    env: process.env,
  });
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  const code = result.status ?? (result.error ? 1 : 0);
  let out = "";
  if (stdout) out += stdout;
  if (stderr) out += (out ? "\n" : "") + stderr;
  if (result.error) out += (out ? "\n" : "") + String(result.error.message);
  if (!out) out = `(exit ${code}, no output)`;
  if (out.length > MAX_BASH_OUT) out = out.slice(0, MAX_BASH_OUT) + "\n… truncated";
  return { ok: code === 0, output: `exit ${code}\n${out}` };
}

function toolGrep(
  pattern: string,
  searchPath: string | undefined,
  glob: string | undefined,
  ctx: ToolContext
): ToolResult {
  let target = ctx.projectDir;
  if (searchPath) {
    const resolved = resolveInProject(ctx.projectDir, searchPath);
    if (!("path" in resolved)) return resolved;
    target = resolved.path;
  }
  const args = ["-n", "--no-heading", "-e", pattern];
  if (glob) args.push("--glob", glob);
  args.push(target);

  const rg = spawnSync("rg", args, {
    encoding: "utf8",
    cwd: ctx.projectDir,
    maxBuffer: MAX_BASH_OUT,
  });
  if (rg.error && (rg.error as NodeJS.ErrnoException).code === "ENOENT") {
    // Fallback: use grep -R
    const gArgs = ["-Rn", "-E", pattern, target];
    const g = spawnSync("grep", gArgs, {
      encoding: "utf8",
      cwd: ctx.projectDir,
      maxBuffer: MAX_BASH_OUT,
    });
    const out = (g.stdout || g.stderr || "").trim() || "(no matches)";
    return { ok: true, output: out.slice(0, MAX_BASH_OUT) };
  }
  if (rg.status === 1) return { ok: true, output: "(no matches)" };
  const out = (rg.stdout || rg.stderr || "").trim();
  return { ok: rg.status === 0, output: (out || "(no matches)").slice(0, MAX_BASH_OUT) };
}

function toolScan(scanPath: string | undefined, ctx: ToolContext): ToolResult {
  let resolved = path.resolve(ctx.projectDir);
  if (scanPath) {
    const jailed = resolveInProject(ctx.projectDir, scanPath);
    if (!("path" in jailed)) return jailed;
    resolved = jailed.path;
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, output: `Path not found: ${scanPath}` };
  }

  let result;
  try {
    result = scanFile(resolved, defaultRulesDir());
  } catch (err: any) {
    const raw = err?.message ?? String(err);
    const msg = /semgrep/i.test(raw) ? raw : `Semgrep scan failed: ${raw}`;
    return {
      ok: false,
      blocked: true,
      output: `SCAN BLOCKED (fail-closed): ${msg}`,
    };
  }
  const loader = new SpectreRulesLoader(ctx.projectDir);
  loader.load();
  const { active, suppressed, blocked } = loader.applyToFindings(result.findings);

  const rel = (f: Finding) => path.relative(ctx.projectDir, f.file) || path.basename(f.file);
  const order = { critical: 0, warning: 1, info: 2 } as const;
  const sorted = [...active].sort((a, b) => order[a.severity] - order[b.severity]);
  const counts = {
    critical: active.filter((f) => f.severity === "critical").length,
    warning: active.filter((f) => f.severity === "warning").length,
    info: active.filter((f) => f.severity === "info").length,
  };

  const target = scanPath ?? ".";
  if (active.length === 0) {
    return {
      ok: true,
      output: `Spectre scan of ${target}: clean ✓ (0 findings${suppressed.length ? `, ${suppressed.length} suppressed by .spectrerules` : ""})`,
    };
  }

  const lines = [
    `Spectre scan of ${target}: ${counts.critical} critical · ${counts.warning} warning · ${counts.info} info` +
      (suppressed.length ? ` · ${suppressed.length} suppressed` : ""),
    blocked ? "Status: at/above the project's block threshold — these must be fixed." : "Status: below block threshold.",
    "",
    ...sorted.map(
      (f) =>
        `- [${f.severity}] ${f.rule} @ ${rel(f)}:${f.line} — ${f.title}` +
        (f.fix ? `\n  Fix: ${f.fix}` : "")
    ),
  ];
  const output = lines.join("\n");
  return { ok: true, output: output.slice(0, MAX_BASH_OUT), blocked, findings: active };
}

function toolGlob(pattern: string, ctx: ToolContext): ToolResult {
  // Prefer rg --files -g pattern; fallback to find
  const rg = spawnSync("rg", ["--files", "-g", pattern, ctx.projectDir], {
    encoding: "utf8",
    maxBuffer: MAX_BASH_OUT,
  });
  if (!rg.error) {
    const files = (rg.stdout || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 200)
      .map((f) => path.relative(ctx.projectDir, f) || f);
    return { ok: true, output: files.length ? files.join("\n") : "(no matches)" };
  }

  const matches: string[] = [];
  walk(ctx.projectDir, ctx.projectDir, pattern, matches);
  return {
    ok: true,
    output: matches.length ? matches.slice(0, 200).join("\n") : "(no matches)",
  };
}

function walk(root: string, dir: string, pattern: string, out: string[]): void {
  if (out.length >= 200) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const re = globToRegExp(pattern);
  for (const ent of entries) {
    if (ent.name === "node_modules" || ent.name === ".git" || ent.name === "dist") continue;
    const full = path.join(dir, ent.name);
    const rel = path.relative(root, full);
    if (ent.isDirectory()) walk(root, full, pattern, out);
    else if (re.test(rel) || re.test(ent.name)) out.push(rel);
  }
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "{{GLOBSTAR}}")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/{{GLOBSTAR}}/g, ".*");
  return new RegExp(`^${escaped}$`);
}

// ─── Haunt tool (async) ──────────────────────────────────────────────────────
// runTool is synchronous for the classic tools; Haunt is a long-running
// async pipeline, so chat calls runToolAsync, which delegates everything
// except `haunt` to runTool unchanged.

export async function runToolAsync(
  name: ToolName,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolResult> {
  if (name !== "haunt") return runTool(name, args, ctx);
  const { runHaunt, runHauntDryRun } = await import("../haunt");
  try {
    if (args.dry_run === true) {
      const { run, candidates, dir } = runHauntDryRun(ctx.projectDir, {
        maxCostUsd: typeof args.max_cost_usd === "number" ? args.max_cost_usd : undefined,
        maxCandidates: typeof args.max_candidates === "number" ? args.max_candidates : undefined,
      });
      const top = candidates
        .slice(0, 10)
        .map((c) => `- [${c.severity}] ${c.file}:${c.line} — ${c.title}`)
        .join("\n");
      return {
        ok: true,
        output:
          `Haunt dry run ${run.hauntId}: ${run.candidateCount} candidates queued, no model calls made.\n` +
          top +
          `\nState: ${dir}`,
      };
    }
    const result = await runHaunt(ctx.projectDir, {
      maxCostUsd: typeof args.max_cost_usd === "number" ? args.max_cost_usd : undefined,
      maxCandidates: typeof args.max_candidates === "number" ? args.max_candidates : undefined,
      provider: ctx.provider,
      model: ctx.model,
    });
    const r = result.report;
    const light =
      r.trafficLight === "safe"
        ? "Safe to share"
        : r.trafficLight === "serious"
          ? "Serious problems"
          : "Fix before sharing";
    const topConfirmed = r.confirmed
      .slice(0, 5)
      .map((f) => `- [${f.verdict.severity}] ${f.candidate.file}:${f.candidate.line} — ${f.verdict.category}: ${f.verdict.explanation}`)
      .join("\n");
    return {
      ok: true,
      output:
        `Haunt ${result.run.hauntId} finished: ${light}. ` +
        `Confirmed ${r.confirmed.length} · unverified ${r.unverified.length} · needs-human ${r.needsHuman.length} · ` +
        `refuted ${r.refuted.length} · dismissed ${r.dismissed.length} · errors ${r.errors.length}. ` +
        `Spend $${result.spendUsd.toFixed(4)}${result.capped ? " (run was capped — partial results)" : ""}.\n` +
        (topConfirmed ? `Top confirmed findings:\n${topConfirmed}\n` : "") +
        `Full report: ${result.dir}/report.md`,
    };
  } catch (err: any) {
    return { ok: false, output: `Haunt failed: ${err?.message ?? String(err)}` };
  }
}
