import type { Finding } from "@spectre-agent/shared";
import type { HarnessPhase } from "./state";
import type { TaskComplexity } from "./task-router";

export interface FindingSummary {
  severity: string;
  rule: string;
  file: string;
  title: string;
}

export interface AgentWorkingState {
  changedFiles: string[];
  currentPhase: HarnessPhase;
  complexity: TaskComplexity | null;
  securityStatus: "unknown" | "pass" | "blocked";
  verificationStatus: "pending" | "pass" | "fail" | "incomplete";
  pendingApprovals: string[];
  findings: FindingSummary[];
  /** Relative paths whose content is known from successful write/edit this session */
  knownFileContents: Map<string, string>;
  duplicateReads: number;
  fileReads: number;
}

export function createWorkingState(phase: HarnessPhase): AgentWorkingState {
  return {
    changedFiles: [],
    currentPhase: phase,
    complexity: null,
    securityStatus: "unknown",
    verificationStatus: "pending",
    pendingApprovals: [],
    findings: [],
    knownFileContents: new Map(),
    duplicateReads: 0,
    fileReads: 0,
  };
}

export function recordWrite(
  state: AgentWorkingState,
  relPath: string,
  content: string,
  blocked: boolean,
  findings?: Finding[]
): void {
  const key = relPath.replace(/\\/g, "/");
  if (!blocked) {
    if (!state.changedFiles.includes(key)) state.changedFiles.push(key);
    state.knownFileContents.set(key, content);
    state.securityStatus = "pass";
  } else {
    state.securityStatus = "blocked";
  }
  if (findings?.length) {
    state.findings = findings.slice(0, 20).map((f) => ({
      severity: f.severity,
      rule: f.rule,
      file: f.file,
      title: f.title,
    }));
  }
}

export function formatWorkingStateDelta(state: AgentWorkingState): string {
  const files =
    state.changedFiles.length === 0
      ? "(none)"
      : state.changedFiles
          .slice(-12)
          .map((f) => `  ${f}`)
          .join("\n");
  return [
    "changed:",
    files,
    `phase: ${state.currentPhase}`,
    `complexity: ${state.complexity ?? "n/a"}`,
    `security: ${state.securityStatus}`,
    `verification: ${state.verificationStatus}`,
  ].join("\n");
}
