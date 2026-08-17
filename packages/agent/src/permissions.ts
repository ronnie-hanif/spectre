import type { PermissionEffect, PermissionPreset, ToolName } from "@spectre/shared";
import { classifyBash, type BashRiskLabel } from "./harness/bash-policy";

export type PermissionRules = Record<ToolName, PermissionEffect>;

export const PRESET_RULES: Record<PermissionPreset, PermissionRules> = {
  cautious: {
    read: "allow",
    grep: "allow",
    glob: "allow",
    scan: "allow",
    retrieve: "allow",
    write: "ask",
    edit: "ask",
    bash: "ask",
  },
  balanced: {
    read: "allow",
    grep: "allow",
    glob: "allow",
    scan: "allow",
    retrieve: "allow",
    write: "ask",
    edit: "ask",
    bash: "ask",
  },
  autopilot: {
    read: "allow",
    grep: "allow",
    glob: "allow",
    scan: "allow",
    retrieve: "allow",
    write: "allow",
    edit: "allow",
    bash: "allow",
  },
};

export const PRESET_LABELS: Record<PermissionPreset, string> = {
  cautious: "Cautious — read freely; confirm every edit and shell command",
  balanced: "Balanced — confirm edits; safe shell allow-listed, else ask",
  autopilot: "Autopilot — mostly allow; still confirm push/publish/destructive/network",
};

export interface EffectDecision {
  effect: PermissionEffect;
  /** Present for bash — Vegvisir-style risk label */
  riskLabel?: BashRiskLabel;
  reason?: string;
}

export class PermissionManager {
  preset: PermissionPreset;
  rules: PermissionRules;
  /** Session-level always-allow patterns: `${tool}:${pattern}` */
  private sessionAllow = new Set<string>();

  constructor(preset: PermissionPreset) {
    this.preset = preset;
    this.rules = { ...PRESET_RULES[preset] };
  }

  decide(tool: ToolName, detail: string): EffectDecision {
    // Bash: classify FIRST. Deny-tier and destructive commands can never be
    // bypassed by a session always-allow.
    if (tool === "bash") {
      const c = classifyBash(detail, this.preset);
      if (c.label === "command-deny" || c.label === "command-destructive") {
        return { effect: c.effect, riskLabel: c.label, reason: c.reason };
      }
      if (this.sessionAllow.has("bash:*")) {
        return { effect: "allow", reason: "session always-allow" };
      }
      return { effect: c.effect, riskLabel: c.label, reason: c.reason };
    }

    if (this.sessionAllow.has(`${tool}:*`)) {
      return { effect: "allow", reason: "session always-allow" };
    }

    return { effect: this.rules[tool] ?? "ask" };
  }

  effectFor(tool: ToolName, detail: string): PermissionEffect {
    return this.decide(tool, detail).effect;
  }

  /** "always this session" approves the TOOL, not just this exact command. */
  rememberAlways(tool: ToolName, _detail: string): void {
    this.sessionAllow.add(`${tool}:*`);
  }

  setPreset(preset: PermissionPreset): void {
    this.preset = preset;
    this.rules = { ...PRESET_RULES[preset] };
  }
}
