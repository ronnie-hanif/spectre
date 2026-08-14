import * as fs from "fs";
import * as path from "path";
import { POLICY_VERSION } from "./policy";
import type { VerifyEvidence } from "./verify";

export type DecisionOutcome =
  | "allow"
  | "ask"
  | "deny"
  | "blocked"
  | "rejected"
  | "ok"
  | "error"
  | "pass"
  | "fail";

export interface DecisionEvent {
  ts: string;
  workflow_id: string;
  policy_version: string;
  run_id: string;
  kind: "tool" | "phase" | "verify" | "permission" | "validate_pre" | "session";
  tool?: string;
  detail?: string;
  decision: DecisionOutcome;
  reason?: string;
  /** Redacted short note — never secrets */
  note?: string;
}

export interface RunManifest {
  run_id: string;
  workflow_id: string;
  policy_version: string;
  project_dir: string;
  started_at: string;
  ended_at?: string;
  phase?: string;
  verify?: { ok: boolean; summary: string; checked_at: string };
}

export class RunLedger {
  readonly runDir: string;
  readonly decisionsPath: string;
  readonly manifestPath: string;
  private manifest: RunManifest;

  constructor(
    projectDir: string,
    opts: { runId: string; workflowId: string; policyVersion?: string }
  ) {
    this.runDir = path.join(projectDir, ".spectre", "runs", opts.runId);
    fs.mkdirSync(this.runDir, { recursive: true });
    this.decisionsPath = path.join(this.runDir, "decisions.jsonl");
    this.manifestPath = path.join(this.runDir, "manifest.json");
    this.manifest = {
      run_id: opts.runId,
      workflow_id: opts.workflowId,
      policy_version: opts.policyVersion ?? POLICY_VERSION,
      project_dir: projectDir,
      started_at: new Date().toISOString(),
    };
    this.flushManifest();
    this.record({
      kind: "session",
      decision: "ok",
      reason: "session_start",
      workflow_id: opts.workflowId,
      policy_version: this.manifest.policy_version,
      run_id: opts.runId,
      ts: this.manifest.started_at,
    });
  }

  get workflowId(): string {
    return this.manifest.workflow_id;
  }

  get runId(): string {
    return this.manifest.run_id;
  }

  get policyVersion(): string {
    return this.manifest.policy_version;
  }

  setWorkflowId(id: string): void {
    this.manifest.workflow_id = id;
    this.flushManifest();
    this.record({
      kind: "session",
      decision: "ok",
      reason: "workflow_id_set",
      note: id,
      workflow_id: id,
      policy_version: this.manifest.policy_version,
      run_id: this.manifest.run_id,
      ts: new Date().toISOString(),
    });
  }

  setPhase(phase: string): void {
    this.manifest.phase = phase;
    this.flushManifest();
  }

  record(partial: Omit<DecisionEvent, "workflow_id" | "policy_version" | "run_id" | "ts"> &
    Partial<Pick<DecisionEvent, "workflow_id" | "policy_version" | "run_id" | "ts">>): void {
    const event: DecisionEvent = {
      ts: partial.ts ?? new Date().toISOString(),
      workflow_id: partial.workflow_id ?? this.manifest.workflow_id,
      policy_version: partial.policy_version ?? this.manifest.policy_version,
      run_id: partial.run_id ?? this.manifest.run_id,
      kind: partial.kind,
      tool: partial.tool,
      detail: redactDetail(partial.detail),
      decision: partial.decision,
      reason: partial.reason,
      note: partial.note,
    };
    fs.appendFileSync(this.decisionsPath, JSON.stringify(event) + "\n", "utf8");
  }

  recordVerify(v: VerifyEvidence): void {
    this.manifest.verify = {
      ok: v.ok,
      summary: v.summary,
      checked_at: v.checkedAt,
    };
    this.flushManifest();
    fs.writeFileSync(
      path.join(this.runDir, "verification.json"),
      JSON.stringify(v, null, 2),
      "utf8"
    );
    this.record({
      kind: "verify",
      decision: v.ok ? "pass" : "fail",
      reason: v.summary.split("\n")[0],
    });
  }

  end(): void {
    this.manifest.ended_at = new Date().toISOString();
    this.flushManifest();
  }

  private flushManifest(): void {
    fs.writeFileSync(this.manifestPath, JSON.stringify(this.manifest, null, 2), "utf8");
  }
}

function redactDetail(detail?: string): string | undefined {
  if (!detail) return detail;
  let s = detail.slice(0, 240);
  s = s.replace(/sk-[a-zA-Z0-9_-]{10,}/g, "sk-***");
  s = s.replace(/sk-ant-[a-zA-Z0-9_-]{10,}/g, "sk-ant-***");
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/-]+/gi, "Bearer ***");
  return s;
}

/** List recent runs under .spectre/runs (newest first). */
export function listRuns(projectDir: string, limit = 10): RunManifest[] {
  const root = path.join(projectDir, ".spectre", "runs");
  if (!fs.existsSync(root)) return [];
  const dirs = fs
    .readdirSync(root)
    .map((name) => {
      const manifestPath = path.join(root, name, "manifest.json");
      if (!fs.existsSync(manifestPath)) return null;
      try {
        return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as RunManifest;
      } catch {
        return null;
      }
    })
    .filter((m): m is RunManifest => Boolean(m))
    .sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
  return dirs.slice(0, limit);
}
