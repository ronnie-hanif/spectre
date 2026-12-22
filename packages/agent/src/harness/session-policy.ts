import { spawnSync } from "child_process";
import type { PermissionPreset, Severity } from "@spectre-agent/shared";
import { SpectreRulesLoader } from "@spectre-agent/rules";
import { isProtectedBranch } from "./validate-pre";
import { POLICY_VERSION } from "./policy";
import type { BashRiskLabel } from "./bash-policy";

export interface BranchPolicy {
  protected: boolean;
  branch: string | null;
  allowMainWrites: boolean;
}

export interface BashPolicySnapshot {
  /** Labels that always ask even on Autopilot */
  alwaysAskLabels: BashRiskLabel[];
}

export interface WritePolicy {
  blockOn: Severity;
  suppressRules: string[];
}

export interface SessionPolicy {
  preset: PermissionPreset;
  allowedPaths: string[];
  deniedPaths: string[];
  branchPolicy: BranchPolicy;
  bashPolicy: BashPolicySnapshot;
  writePolicy: WritePolicy;
  scope: string[];
  workflowId: string;
  policyVersion: string;
  projectDir: string;
}

export function compileSessionPolicy(opts: {
  projectDir: string;
  preset: PermissionPreset;
  workflowId: string;
  allowMainWrites?: boolean;
  scopeGlobs?: string[];
  policyVersion?: string;
}): SessionPolicy {
  const loader = new SpectreRulesLoader(opts.projectDir);
  loader.load();
  const rules = loader.get();

  let branch: string | null = null;
  try {
    const gitBin = process.env.SPECTRE_GIT_BIN?.trim() || "git";
    const r = spawnSync(gitBin, ["-C", opts.projectDir, "rev-parse", "--abbrev-ref", "HEAD"], {
      encoding: "utf8",
    });
    if (r.status === 0) branch = (r.stdout || "").trim() || null;
  } catch {
    branch = null;
  }

  const protectedBranch = isProtectedBranch(opts.projectDir);

  return {
    preset: opts.preset,
    allowedPaths: ["**/*"],
    deniedPaths: [],
    branchPolicy: {
      protected: protectedBranch,
      branch,
      allowMainWrites: opts.allowMainWrites ?? false,
    },
    bashPolicy: {
      alwaysAskLabels: [
        "command-destructive",
        "command-external-write",
        "command-network",
        "command-dynamic-shell",
        "command-registry-write",
        "command-deny",
      ],
    },
    writePolicy: {
      blockOn: rules.blockOn ?? "critical",
      suppressRules: rules.suppressRules ?? [],
    },
    scope: opts.scopeGlobs ?? [],
    workflowId: opts.workflowId,
    policyVersion: opts.policyVersion ?? POLICY_VERSION,
    projectDir: opts.projectDir,
  };
}

export function refreshBranchPolicy(policy: SessionPolicy): void {
  policy.branchPolicy.protected = isProtectedBranch(policy.projectDir);
}
