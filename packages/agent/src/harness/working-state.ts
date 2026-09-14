import type { HarnessPhase } from "./state";
import type { TaskComplexity } from "./task-router";

export interface AgentWorkingState {
  changedFiles: string[];
  currentPhase: HarnessPhase;
  complexity: TaskComplexity | null;
  securityStatus: "unknown" | "pass" | "blocked";
  verificationStatus: "pending" | "pass" | "fail";
  /** Relative paths whose content is known from successful write/edit this session */
  knownFileContents: Map<string, string>;
}

export function createWorkingState(phase: HarnessPhase): AgentWorkingState {
  return {
    changedFiles: [],
    currentPhase: phase,
    complexity: null,
    securityStatus: "unknown",
    verificationStatus: "pending",
    knownFileContents: new Map(),
  };
}

export function recordWrite(
  state: AgentWorkingState,
  relPath: string,
  content: string,
  blocked: boolean
): void {
  const key = relPath.replace(/\\/g, "/");
  if (!blocked) {
    if (!state.changedFiles.includes(key)) state.changedFiles.push(key);
    state.knownFileContents.set(key, content);
    state.securityStatus = "pass";
  } else {
    state.securityStatus = "blocked";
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
