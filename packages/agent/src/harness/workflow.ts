import type { HarnessPhase, HarnessState } from "./state";
import type { TaskComplexity } from "./task-router";
import { ensureSpecDir } from "./state";

export interface WorkflowTransition {
  phase: HarnessPhase;
  activeSkill: string | null;
  planApproved?: boolean;
  /** Optional user-message prompt injected into the agent turn */
  prompt?: string;
  note: string;
}

/**
 * Adaptive workflow: map complexity → starting phase / prompt.
 * Slash commands remain explicit overrides.
 */
export function beginAdaptiveWorkflow(
  projectDir: string,
  harness: HarnessState,
  complexity: TaskComplexity,
  userText: string
): WorkflowTransition {
  if (complexity === "complex") {
    const topic = userText.slice(0, 80);
    const specDir = ensureSpecDir(projectDir, topic || "work");
    harness.specDir = specDir;
    harness.phase = "research";
    harness.planApproved = false;
    harness.activeSkill = "spectre-research";
    harness.ledger?.setPhase("research");
    return {
      phase: "research",
      activeSkill: "spectre-research",
      planApproved: false,
      note: "high-risk/complex — research before product writes",
      prompt:
        `High-risk change detected. Research the codebase for: ${userText}\n` +
        `Write findings to ${specDir}/research.md. Do NOT modify product code yet — ` +
        `product writes require /approve then /implement (or wait for plan approval).`,
    };
  }

  // conversational / tiny / standard: stay in freeform chat (writes allowed, still scanned)
  harness.phase = "chat";
  harness.planApproved = true; // no formal approve gate for tiny/standard/conversational
  harness.activeSkill = "spectre-orchestrator";
  harness.ledger?.setPhase("chat");

  if (complexity === "conversational") {
    return {
      phase: "chat",
      activeSkill: "spectre-orchestrator",
      planApproved: true,
      note: "",
      // Pass through unchanged — no plan/implement scaffolding on Q&A
      prompt: userText,
    };
  }

  if (complexity === "tiny") {
    return {
      phase: "chat",
      activeSkill: "spectre-orchestrator",
      planApproved: true,
      note: "tiny task — implement directly, then lightweight verify",
      prompt:
        `${userText}\n\n` +
        `[Spectre routing: tiny] Implement the change directly. ` +
        `Do not write a formal plan. Prefer minimal edits. ` +
        `After edits, say when ready for verification.`,
    };
  }

  return {
    phase: "chat",
    activeSkill: "spectre-orchestrator",
    planApproved: true,
    note: "standard task — lightweight internal plan, then implement",
    prompt:
      `${userText}\n\n` +
      `[Spectre routing: standard] Form a brief internal plan, then implement. ` +
      `No /approve required unless you hit a high-risk path. ` +
      `After edits, request verification.`,
  };
}

export function requiresFormalApproval(harness: HarnessState): boolean {
  return (
    harness.phase === "research" ||
    harness.phase === "plan" ||
    (harness.phase === "approved" && !harness.planApproved)
  );
}
