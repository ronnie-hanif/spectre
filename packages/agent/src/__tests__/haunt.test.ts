import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { runHauntDryRun } from "../haunt";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-haunt-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("runHauntDryRun (M1)", () => {
  it("persists run.json + candidates.jsonl and makes no model calls", () => {
    fs.writeFileSync(path.join(dir, "app.ts"), "el.innerHTML = userHtml;\n");
    const { run, candidates, dir: stateDir } = runHauntDryRun(dir, { includeFindings: false });

    expect(run.dryRun).toBe(true);
    expect(run.caps.maxCostUsd).toBe(10);
    expect(run.candidateCount).toBe(candidates.length);
    expect(candidates.length).toBeGreaterThan(0);

    const runJson = JSON.parse(fs.readFileSync(path.join(stateDir, "run.json"), "utf-8"));
    expect(runJson.hauntId).toBe(run.hauntId);
    const lines = fs.readFileSync(path.join(stateDir, "candidates.jsonl"), "utf-8").trim().split("\n");
    expect(lines).toHaveLength(candidates.length);
    const first = JSON.parse(lines[0]);
    expect(first.status).toBe("queued");
    expect(first.window).toContain("innerHTML");
  });

  it("records truncation when the cap is hit", () => {
    const lines = Array.from({ length: 5 }, (_, i) => `eval(x${i});`).join("\n");
    fs.writeFileSync(path.join(dir, "a.ts"), lines);
    const { run } = runHauntDryRun(dir, { includeFindings: false, maxCandidates: 2 });
    expect(run.truncated).toBe(true);
    expect(run.candidateCount).toBe(2);
  });
});
