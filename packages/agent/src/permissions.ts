import type { PermissionEffect, PermissionPreset, ToolName } from "@spectre/shared";

export type PermissionRules = Record<ToolName, PermissionEffect>;

const DANGEROUS_BASH =
  /\b(rm\s+-rf|rm\s+-fr|git\s+push\s+.*--force|git\s+push\s+-f\b|mkfs\b|dd\s+if=|shutdown\b|reboot\b|diskutil\s+erase)/i;

export const PRESET_RULES: Record<PermissionPreset, PermissionRules> = {
  cautious: {
    read: "allow",
    grep: "allow",
    glob: "allow",
    scan: "allow",
    write: "ask",
    edit: "ask",
    bash: "ask",
  },
  balanced: {
    read: "allow",
    grep: "allow",
    glob: "allow",
    scan: "allow",
    write: "ask",
    edit: "ask",
    bash: "ask",
  },
  autopilot: {
    read: "allow",
    grep: "allow",
    glob: "allow",
    scan: "allow",
    write: "allow",
    edit: "allow",
    bash: "allow",
  },
};

export const PRESET_LABELS: Record<PermissionPreset, string> = {
  cautious: "Cautious — read freely; confirm every edit and shell command",
  balanced: "Balanced — confirm edits; confirm shell (safe git/status allowlisted)",
  autopilot: "Autopilot — mostly allow; still confirm destructive shell",
};

const BALANCED_BASH_ALLOW =
  /^(git (status|diff|log|show|branch)\b|ls\b|pwd\b|cat\b|head\b|tail\b|rg\b|grep\b|find\b|echo\b|node --version|npm (test|run|ls)\b|pnpm (test|run|ls)\b)/;

export class PermissionManager {
  preset: PermissionPreset;
  rules: PermissionRules;
  /** Session-level always-allow patterns: `${tool}:${pattern}` */
  private sessionAllow = new Set<string>();

  constructor(preset: PermissionPreset) {
    this.preset = preset;
    this.rules = { ...PRESET_RULES[preset] };
  }

  effectFor(tool: ToolName, detail: string): PermissionEffect {
    const key = `${tool}:${detail}`;
    if (this.sessionAllow.has(key) || this.sessionAllow.has(`${tool}:*`)) {
      return "allow";
    }

    // Safety overrides
    if (tool === "bash" && DANGEROUS_BASH.test(detail)) return "ask";
    if (this.preset === "balanced" && tool === "bash" && BALANCED_BASH_ALLOW.test(detail.trim())) {
      return "allow";
    }

    return this.rules[tool] ?? "ask";
  }

  rememberAlways(tool: ToolName, detail: string): void {
    this.sessionAllow.add(`${tool}:${detail}`);
  }

  setPreset(preset: PermissionPreset): void {
    this.preset = preset;
    this.rules = { ...PRESET_RULES[preset] };
  }
}
