/** Risk classification for permission prompts — orthogonal to bash labels. */

export type ChangeRisk = "low" | "medium" | "high";

import type { PermissionEffect, PermissionPreset, ToolName } from "@spectre-agent/shared";

const HIGH_PATH =
  /(^|\/)(auth|authorization|permission|security|secret|secrets|\.github\/workflows|infra|terraform|docker|k8s|kubernetes|migration|migrations|ci)(\/|$)/i;

const LOW_PATH =
  /\.(md|mdx|txt|css|scss|svg|png|jpg|jpeg|gif|webp)$/i;

const LOW_NAME =
  /(^|\/)(readme|changelog|license|docs?|test|tests|__tests__|spec|fixtures)(\/|$)/i;

export function classifyChangeRisk(
  tool: ToolName,
  detail: string
): ChangeRisk {
  if (tool === "read" || tool === "grep" || tool === "glob" || tool === "scan" || tool === "retrieve") {
    return "low";
  }
  if (tool === "bash") {
    // bash risk is handled by classifyBash; treat as high for write-like default
    return "high";
  }

  const path = detail.replace(/\\/g, "/");
  if (HIGH_PATH.test(path)) return "high";
  if (LOW_PATH.test(path) || LOW_NAME.test(path)) return "low";
  if (tool === "write" || tool === "edit") return "medium";
  return "medium";
}

/** Map preset + change risk → permission effect for write/edit (bash stays bash-policy). */
export function effectForChangeRisk(
  preset: PermissionPreset,
  risk: ChangeRisk
): PermissionEffect {
  if (preset === "cautious") {
    if (risk === "low") return "allow";
    return "ask";
  }
  if (preset === "balanced") {
    if (risk === "high") return "ask";
    return "allow";
  }
  // Autopilot: allow write/edit at all risk levels where the write gate
  // and validate_pre still enforce hard boundaries. Bash stays on bash-policy.
  return "allow";
}
