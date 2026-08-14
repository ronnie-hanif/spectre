import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { POLICY_VERSION, RunLedger, listRuns } from "../harness";

const tmpDirs: string[] = [];

afterEach(() => {
  for (const d of tmpDirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  tmpDirs.length = 0;
});

describe("RunLedger", () => {
  it("writes manifest + decisions.jsonl under .spectre/runs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-ledger-"));
    tmpDirs.push(dir);
    const ledger = new RunLedger(dir, {
      runId: "run-test-1",
      workflowId: "wf-auth",
    });
    expect(ledger.policyVersion).toBe(POLICY_VERSION);
    expect(fs.existsSync(path.join(dir, ".spectre", "runs", "run-test-1", "manifest.json"))).toBe(
      true
    );
    ledger.record({
      kind: "tool",
      tool: "bash",
      detail: "echo hi",
      decision: "ok",
    });
    ledger.end();
    const lines = fs
      .readFileSync(ledger.decisionsPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines[0].reason).toBe("session_start");
    expect(lines[0].workflow_id).toBe("wf-auth");
    expect(lines[0].policy_version).toBe(POLICY_VERSION);
    expect(lines.some((e) => e.tool === "bash")).toBe(true);
    const runs = listRuns(dir);
    expect(runs[0]?.run_id).toBe("run-test-1");
  });

  it("redacts secret-like tokens in detail", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-ledger-"));
    tmpDirs.push(dir);
    const ledger = new RunLedger(dir, { runId: "run-redact", workflowId: "wf" });
    ledger.record({
      kind: "tool",
      tool: "bash",
      detail: "export KEY=sk-abcdefghijklmnopqrstuvwxyz012345",
      decision: "ok",
    });
    const last = fs.readFileSync(ledger.decisionsPath, "utf8").trim().split("\n").pop()!;
    expect(last).toContain("sk-***");
    expect(last).not.toContain("sk-abcdefghijklmnopqrstuvwxyz012345");
  });
});
