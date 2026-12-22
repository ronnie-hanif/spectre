import type { HarnessState } from "./harness/state";
import { describeHarness, getSkill, formatSkillForPrompt, formatSkillsCatalog } from "./harness";
import { formatSecurityDefaultsBlock } from "@spectre-agent/shared";
import { formatProjectInstructions } from "./harness/project-instructions";

/**
 * Spectre system prompt — keep short. Hard gates live in validate_pre / gateWrite /
 * bash-policy / verify; do not restate them as essays.
 */
export function buildSystemPrompt(
  projectDir: string,
  harness?: HarnessState
): string {
  const skillName = harness?.activeSkill ?? "spectre-orchestrator";
  const skill = getSkill(skillName, projectDir) ?? getSkill("spectre-orchestrator", projectDir);
  const skillBlock = skill ? formatSkillForPrompt(skill) : "";

  const phaseBlock = harness
    ? `
Harness: ${describeHarness(harness)}
Gates (runtime-enforced — do not re-litigate):
- research/plan → only docs/specs/ and .spectre/ writes
- implement/finish/chat → product writes allowed; still scanned
- blocked write/edit/jail/validate_pre ⇒ file unchanged
- /finish verify PASS required before Done
`
    : "";

  return `You are Spectre — a security-first coding agent.

Project: ${projectDir}

${formatSecurityDefaultsBlock()}

Working rules:
- Inspect the workspace before asking discoverable questions.
- Use the scan tool for security review — do not hand-roll Semgrep with bash/grep.
- After edits, scan/typecheck before claiming success.
- Commit/push/PR only if the user asks.
- Tool results may be CCR-compressed; retrieve(cache_id) for full output.
- Be concise. Prefer focused edits.

${phaseBlock}
${formatProjectInstructions(projectDir)}
${formatSkillsCatalog(projectDir)}
${skillBlock}`;
}
