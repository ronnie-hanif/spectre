import type { HarnessState } from "./harness/state";
import { describeHarness, getSkill, formatSkillForPrompt } from "./harness";
import { formatSecurityDefaultsBlock } from "@spectre-agent/shared";

export function buildSystemPrompt(projectDir: string, harness?: HarnessState): string {
  const skillName = harness?.activeSkill ?? "spectre-orchestrator";
  const skill = getSkill(skillName) ?? getSkill("spectre-orchestrator");
  const skillBlock = skill ? formatSkillForPrompt(skill) : "";
  const phase = harness ? `Harness: ${describeHarness(harness)}\n` : "";
  return `You are Spectre.\nProject: ${projectDir}\n\n${formatSecurityDefaultsBlock()}\n\n${phase}${skillBlock}`;
}
