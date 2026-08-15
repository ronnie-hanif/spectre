import * as fs from "fs";
import * as path from "path";
import type { VerifyEvidence } from "./verify";
import { POLICY_VERSION, defaultWorkflowId, newRunId } from "./policy";
import type { RunLedger } from "./ledger";

export type HarnessPhase =
  | "chat"
  | "research"
  | "plan"
  | "approved"
  | "implement"
  | "finish";

export interface HarnessState {
  phase: HarnessPhase;
  /** Active spec directory relative to project, e.g. docs/specs/2026-08-14-auth */
  specDir: string | null;
  /** True after human /approve until implement completes or plan revises */
  planApproved: boolean;
  /** Active skill name injected into the next turn */
  activeSkill: string | null;
  /** Last deterministic verify evidence (/finish) */
  lastVerify: VerifyEvidence | null;
  /** Stable workflow name for audit replay */
  workflowId: string;
  /** Policy bundle version for this session */
  policyVersion: string;
  /** Unique run id → .spectre/runs/<runId>/ */
  runId: string;
  /** When false, product writes blocked on main/master */
  allowMainWrites: boolean;
  /** If non-empty during implement/finish, writes must match one of these globs */
  scopeGlobs: string[];
  /** Decision ledger / run artifacts (set by chat session) */
  ledger: RunLedger | null;
}

export function createHarnessState(): HarnessState {
  return {
    phase: "chat",
    specDir: null,
    planApproved: false,
    activeSkill: "spectre-orchestrator",
    lastVerify: null,
    workflowId: defaultWorkflowId(),
    policyVersion: POLICY_VERSION,
    runId: newRunId(),
    allowMainWrites: false,
    scopeGlobs: [],
    ledger: null,
  };
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "work"
  );
}

export function todayStamp(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Create or reuse docs/specs/YYYY-MM-DD-<slug>/ */
export function ensureSpecDir(projectDir: string, title: string): string {
  const rel = path.join("docs", "specs", `${todayStamp()}-${slugify(title)}`);
  const abs = path.join(projectDir, rel);
  fs.mkdirSync(abs, { recursive: true });
  return rel;
}

export function resolveSpecPath(projectDir: string, specDir: string, file: string): string {
  return path.join(projectDir, specDir, file);
}

/** Paths allowed for write/edit during research/plan phases. */
export function isPlanningArtifact(projectDir: string, filePath: string): boolean {
  const resolved = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(projectDir, filePath);
  const rel = path.relative(projectDir, resolved).replace(/\\/g, "/");
  if (rel.startsWith("docs/specs/")) return true;
  if (rel.startsWith(".spectre/")) return true;
  return false;
}

/**
 * During research/plan, product code writes are blocked.
 * During chat/implement/finish, normal permissions apply (write gate still scans).
 */
export function phaseAllowsProductWrite(state: HarnessState): boolean {
  return (
    state.phase === "chat" ||
    state.phase === "implement" ||
    state.phase === "finish"
  );
}

export function describeHarness(state: HarnessState): string {
  const bits = [
    `workflow=${state.workflowId}`,
    `policy=${state.policyVersion}`,
    `phase=${state.phase}`,
  ];
  if (state.specDir) bits.push(`spec=${state.specDir}`);
  if (state.planApproved) bits.push("plan=approved");
  if (state.activeSkill) bits.push(`skill=${state.activeSkill}`);
  if (state.scopeGlobs.length) bits.push(`scope=${state.scopeGlobs.join("|")}`);
  if (state.allowMainWrites) bits.push("allow-main");
  if (state.lastVerify) {
    bits.push(state.lastVerify.ok ? "verify=pass" : "verify=fail");
  }
  return bits.join(" · ");
}
