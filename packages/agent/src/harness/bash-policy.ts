import type { PermissionEffect, PermissionPreset } from "@spectre-agent/shared";

/** Vegvisir-inspired risk labels for bash classification. */
export type BashRiskLabel =
  | "command-allow"
  | "command-ask"
  | "command-dynamic-shell"
  | "command-external-write"
  | "command-destructive"
  | "command-registry-write"
  | "command-network"
  | "command-deny";

export interface BashClassification {
  effect: PermissionEffect;
  label: BashRiskLabel;
  reason: string;
}

/** Safe local commands that autopilot/balanced may run without prompting. */
const SAFE_ALLOW =
  /^(git (status|diff|log|show|branch|rev-parse|describe)(\s|$)|ls(\s|$)|pwd$|cat(\s|$)|head(\s|$)|tail(\s|$)|sed -n(\s|$)|rg(\s|$)|grep(\s|$)|find(\s|$)|echo(\s|$)|wc(\s|$)|which(\s|$)|node (--version|-v)$|npm (test|run|ls|view)(\s|$)|pnpm (test|run|ls|exec|typecheck|lint)(\s|$)|yarn (test|run)(\s|$)|tsc(\s|$)|npx tsc(\s|$)|cargo (test|check|clippy|fmt)(\s|$)|go (test|build|vet)(\s|$)|python(3)? (-m pytest|--version)(\s|$)|pytest(\s|$))/;

const SAFE_CD = /^cd\s+\S+$/;

/** Each segment of `a && b && c` must be safe (cd-only, or allow-listed). */
function isSafeCompound(cmd: string): boolean {
  const segments = cmd.split(/\s*&&\s*/).map((s) => s.trim()).filter(Boolean);
  if (segments.length < 2) return false;
  return segments.every(
    (seg) => SAFE_CD.test(seg) || SAFE_ALLOW.test(seg)
  );
}

const DYNAMIC_SHELL =
  /\b(bash|sh|zsh|fish)\s+(-[a-zA-Z]*c|--command)\b|;\s*(rm|curl|wget|dd)\b|`[^`]+`|\$\([^)]+\)/;

const EXTERNAL_WRITE =
  /\bgit\s+push\b|\bgh\s+(pr\s+create|release\s+create|repo\s+edit)\b|\bgit\s+send-email\b/;

const DESTRUCTIVE =
  /\brm\s+(-[a-zA-Z]*f|--force).*|rm\s+-rf\b|rm\s+-fr\b|\bgit\s+clean\b|\bgit\s+reset\s+--hard\b|\bmkfs\b|\bdd\s+if=|\bdiskutil\s+erase|\bshutdown\b|\breboot\b|\bchmod\s+-R\s+777\b/;

const REGISTRY_WRITE =
  /\b(npm|pnpm|yarn)\s+publish\b|\bcargo\s+publish\b|\bdocker\s+(push|login)\b|\btwine\s+upload\b/;

const NETWORK =
  /\b(curl|wget|nc|ncat|ssh|scp|rsync|ftp)\b|\bgit\s+clone\b|\bpip\s+install\b|\bnpm\s+install\b|\bpnpm\s+add\b|\byarn\s+add\b/;

const ALWAYS_DENY =
  /\bmkfs\b.*\/dev\/|\bdd\s+if=.*of=\/dev\/|\b>\s*\/dev\/sd[a-z]/;

/**
 * Classify a bash command for permission effect + risk label.
 * High-risk patterns always ask (even on autopilot), except ALWAYS_DENY → deny.
 */
export function classifyBash(
  command: string,
  preset: PermissionPreset
): BashClassification {
  const cmd = command.trim();
  if (!cmd) {
    return { effect: "deny", label: "command-deny", reason: "Empty command" };
  }

  if (ALWAYS_DENY.test(cmd)) {
    return {
      effect: "deny",
      label: "command-deny",
      reason: "Refusing destructive/disk-wiping pattern",
    };
  }

  if (DESTRUCTIVE.test(cmd)) {
    return {
      effect: "ask",
      label: "command-destructive",
      reason: "Destructive command (rm -rf, git reset --hard, clean, …)",
    };
  }

  if (DYNAMIC_SHELL.test(cmd)) {
    return {
      effect: "ask",
      label: "command-dynamic-shell",
      reason: "Dynamic shell (-c) or nested command substitution",
    };
  }

  if (EXTERNAL_WRITE.test(cmd)) {
    return {
      effect: "ask",
      label: "command-external-write",
      reason: "Publishes or pushes outside the workspace (git push, gh, …)",
    };
  }

  if (REGISTRY_WRITE.test(cmd)) {
    return {
      effect: "ask",
      label: "command-registry-write",
      reason: "Registry/publish operation (npm publish, docker push, …)",
    };
  }

  if (NETWORK.test(cmd)) {
    return {
      effect: "ask",
      label: "command-network",
      reason: "Likely network / install command",
    };
  }

  // Agents constantly prefix with `cd <dir> &&` — judge the actual command.
  // (Destructive/dynamic/network checks above already ran on the full string.)
  const effective = cmd.replace(/^cd\s+\S+\s*&&\s*/, "");
  if (SAFE_ALLOW.test(effective) || isSafeCompound(cmd)) {
    return {
      effect: "allow",
      label: "command-allow",
      reason: "Safe local allow-listed command",
    };
  }

  // Preset default for unclassified commands
  if (preset === "cautious") {
    return {
      effect: "ask",
      label: "command-ask",
      reason: "Cautious preset — confirm shell",
    };
  }
  if (preset === "balanced") {
    return {
      effect: "ask",
      label: "command-ask",
      reason: "Not on the safe allow-list — confirm shell",
    };
  }
  // autopilot: allow unclassified local commands that didn't match risk patterns
  return {
    effect: "allow",
    label: "command-allow",
    reason: "Autopilot — no high-risk pattern matched",
  };
}
