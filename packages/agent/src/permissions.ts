import type { PermissionEffect, PermissionPreset, ToolName } from "@spectre-agent/shared";
import { classifyBash, type BashRiskLabel } from "./harness/bash-policy";
import {
  classifyChangeRisk,
  effectForChangeRisk,
  type ChangeRisk,
} from "./harness/change-risk";

export const PRESET_LABELS: Record<PermissionPreset, string> = {
  cautious: "Cautious — read freely; confirm medium/high-risk edits and shell",
  balanced: "Balanced — low/medium edits free; confirm high-risk + unsafe shell",
  autopilot: "Autopilot — mostly allow; still confirm push/publish/destructive/network",
};

export interface EffectDecision {
  effect: PermissionEffect;
  /** Present for bash — Vegvisir-style risk label */
  riskLabel?: BashRiskLabel;
  /** Present for write/edit — change-risk class */
  changeRisk?: ChangeRisk;
  reason?: string;
}

export class PermissionManager {
  preset: PermissionPreset;
  /** Session-level always-allow patterns: `${tool}:${pattern}` */
  private sessionAllow = new Set<string>();

  constructor(preset: PermissionPreset) {
    this.preset = preset;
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

    // Risk-based write/edit: low friction for docs/tests; ask when risk rises.
    if (tool === "write" || tool === "edit") {
      const risk = classifyChangeRisk(tool, detail);
      const effect = effectForChangeRisk(this.preset, risk);
      return {
        effect,
        changeRisk: risk,
        reason: `change-risk:${risk}`,
      };
    }

    // read/grep/glob/scan/retrieve are read-only — always allowed.
    return { effect: "allow" };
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
  }
}
