export { runChat } from "./chat";
export type { ChatOptions } from "./chat";
export { PermissionManager, PRESET_LABELS, PRESET_RULES } from "./permissions";
export { gateWrite, runTool, runToolAsync } from "./tools";
export { TOOL_DEFINITIONS } from "./tools/definitions";
export { buildSystemPrompt } from "./system";
export { SPECTRE_LOGO, printLogo, printBanner, theme, statusDot, logoFor } from "./ui";
export {
  createHarnessState,
  loadSkills,
  getSkill,
  ensureSpecDir,
  isPlanningArtifact,
  phaseAllowsProductWrite,
  describeHarness,
  jailPath,
  classifyBash,
  runVerify,
  formatVerifyForPrompt,
  compressToolOutput,
  retrieveCached,
  POLICY_VERSION,
  RunLedger,
  validatePreWrite,
} from "./harness";
export type {
  HarnessState,
  HarnessPhase,
  Skill,
  VerifyEvidence,
  BashRiskLabel,
  CompressResult,
} from "./harness";
export { runHauntDryRun, runHaunt, newHauntId, hauntDir, loadHauntRun, findLatestUnfinishedRun, loadLatestReport } from "./haunt";
export { buildFixPrompts, writeFixPrompts } from "./haunt/fix-prompts";
export type { HauntOptions, HauntDryRunResult, HauntRunOptions, HauntRunResult, HauntProgressEvent } from "./haunt";
