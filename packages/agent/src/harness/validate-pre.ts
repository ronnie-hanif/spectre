import { spawnSync } from "child_process";
import * as path from "path";
import type { HarnessState } from "./state";
import { isPlanningArtifact, phaseAllowsProductWrite } from "./state";
import { jailPath } from "./path-jail";

export interface ValidatePreResult {
  ok: boolean;
  reason?: string;
  code?:
    | "path_jail"
    | "phase_gate"
    | "scope_gate"
    | "main_branch"
    | "ok";
}

/**
 * validate_pre — fail closed before applying a write/edit.
 * Order: path jail → phase → main branch → workflow scope.
 */
export function validatePreWrite(
  projectDir: string,
  filePath: string,
  state: HarnessState
): ValidatePreResult {
  const jailed = jailPath(projectDir, filePath);
  if (!jailed.ok) {
    return { ok: false, code: "path_jail", reason: jailed.error };
  }

  const planning = isPlanningArtifact(projectDir, filePath);
  if (!phaseAllowsProductWrite(state) && !planning) {
    return {
      ok: false,
      code: "phase_gate",
      reason:
        `VALIDATE_PRE blocked write to '${filePath}' in phase '${state.phase}'. ` +
        `Product code writes require /approve then /implement (or /chat). ` +
        `Planning artifacts under docs/specs/ are allowed.`,
    };
  }

  if (!planning && !state.allowMainWrites && isProtectedBranch(projectDir)) {
    return {
      ok: false,
      code: "main_branch",
      reason:
        `VALIDATE_PRE blocked write to '${filePath}' on protected branch (main/master). ` +
        `Switch branches or run /allow-main to permit product writes on this branch.`,
    };
  }

  if (
    !planning &&
    state.scopeGlobs.length > 0 &&
    (state.phase === "implement" || state.phase === "finish")
  ) {
    const rel = jailed.relative.replace(/\\/g, "/");
    if (!matchesAnyGlob(rel, state.scopeGlobs)) {
      return {
        ok: false,
        code: "scope_gate",
        reason:
          `VALIDATE_PRE blocked write to '${rel}' — outside workflow scope ` +
          `[${state.scopeGlobs.join(", ")}] for workflow '${state.workflowId}'. ` +
          `Widen scope with /scope <glob> or write only in-scope files.`,
      };
    }
  }

  return { ok: true, code: "ok" };
}

/**
 * Protected branch = main/master, OR unknown git state.
 * Fail-closed: spawn failure, non-zero exit, empty branch → treat as protected.
 * Only `/allow-main` (state.allowMainWrites) overrides product writes.
 */
export function isProtectedBranch(projectDir: string): boolean {
  const bin = process.env.SPECTRE_GIT_BIN?.trim() || "git";
  const result = spawnSync(bin, ["-C", projectDir, "rev-parse", "--abbrev-ref", "HEAD"], {
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) return true;
  const branch = (result.stdout || "").trim();
  if (!branch) return true;
  return branch === "main" || branch === "master";
}

function matchesAnyGlob(relPath: string, globs: string[]): boolean {
  return globs.some((g) => matchGlob(relPath, g));
}

/** Minimal glob: * and ** and trailing /** */
function matchGlob(relPath: string, glob: string): boolean {
  const g = glob.replace(/\\/g, "/").replace(/^\.\//, "");
  const p = relPath.replace(/\\/g, "/");
  if (g === "**" || g === "**/*" || g === "*") return true;
  const escaped = g
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "{{GS}}")
    .replace(/\*/g, "[^/]*")
    .replace(/{{GS}}/g, ".*");
  return new RegExp(`^${escaped}$`).test(p) || new RegExp(`^${escaped}/`).test(p + "/");
}

export function normalizeScopeGlob(raw: string): string {
  const s = raw.trim().replace(/\\/g, "/");
  if (!s) return "**/*";
  if (s.endsWith("/")) return s + "**";
  // bare directory name → dir/**
  if (!s.includes("*") && !path.extname(s)) return s.replace(/\/?$/, "/") + "**";
  return s;
}
