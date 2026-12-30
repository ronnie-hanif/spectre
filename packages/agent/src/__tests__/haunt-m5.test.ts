import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { CompletionResult, Verdict } from "@spectre-agent/shared";
import {
  runHaunt,
  runHauntDryRun,
  findLatestUnfinishedRun,
  loadHauntRun,
} from "../haunt";
import type { CompleteFn } from "../haunt/investigator";

// RSI round 2 regression (Dec 29, 2026): round 1's resume treated errored
// candidates as completed, so the 11 candidates whose investigator had
// errored (12-round cap, malformed verdict) were never retried — the six
// hardest production candidates stayed permanently uninvestigated. Errors
// are retryable state: a resumed run must re-investigate them, and the
// eventual verdict must supersede the error on disk.

const SRC = [
  "export function greet(el: any, name: string) { el.innerHTML = name; }",
  "export function runCode(req: any) { return eval(req.query.code); }",
  "",
].join("\n");

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-haunt-m5-"));
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "a.ts"), SRC);
  fs.writeFileSync(path.join(dir, "src", "b.ts"), SRC);
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function ok(content: string): CompletionResult {
  return {
    message: { role: "assistant", content },
    usage: { inputTokens: 100, outputTokens: 50 },
    model: "test-model",
    provider: "anthropic",
  };
}

/** Hand-build a real (non-dry) capped run on disk; caller fills verdicts.jsonl. */
function seedRun(status = "capped") {
  const { run, candidates, dir: runDir } = runHauntDryRun(dir, { includeFindings: false });
  const runJson = JSON.parse(fs.readFileSync(path.join(runDir, "run.json"), "utf8"));
  runJson.dryRun = false;
  runJson.status = status;
  fs.writeFileSync(path.join(runDir, "run.json"), JSON.stringify(runJson, null, 2) + "\n");
  return { run, candidates, runDir };
}

describe("resume retries errored candidates", () => {
  it("an errored candidate is re-investigated on resume; its verdict supersedes the error", async () => {
    const { run, candidates, runDir } = seedRun();
    expect(candidates.length).toBeGreaterThanOrEqual(3);
    const dismissed: Verdict = {
      candidateId: candidates[0].id,
      outcome: "dismissed",
      dismissalReason: "test-only",
      explanation: "Verdict written before the run capped.",
    };
    const errorLine = JSON.stringify({
      candidateId: candidates[1].id,
      error: "investigator crashed: simulated provider 429",
      costUsd: 0,
    });
    fs.writeFileSync(
      path.join(runDir, "verdicts.jsonl"),
      JSON.stringify(dismissed) + "\n" + errorLine + "\n"
    );

    const before = loadHauntRun(dir, run.hauntId);
    expect(before?.verdicts).toHaveLength(1);
    expect(Object.keys(before?.errors ?? {})).toEqual([candidates[1].id]);

    const investigated = new Set<string>();
    const counting: CompleteFn = async (req) => {
      const firstUser = req.messages.find((m) => m.role === "user")?.content ?? "";
      const id = firstUser.match(/Candidate: (\S+)/)?.[1] ?? "?";
      investigated.add(id);
      return ok(JSON.stringify({
        outcome: "dismissed", dismissalReason: "false-pattern",
        explanation: "Investigated on resume; not exploitable in this fixture.",
      }));
    };

    const res = await runHaunt(dir, {
      resume: run.hauntId,
      includeFindings: false,
      provider: "anthropic",
      model: "test-model",
      concurrency: 1,
      completeFn: counting,
    });

    expect(res.run.status).toBe("completed");
    // The errored candidate WAS retried; the verdicted one was NOT.
    expect(investigated.has(candidates[1].id)).toBe(true);
    expect(investigated.has(candidates[0].id)).toBe(false);
    expect(investigated.size).toBe(candidates.length - 1);
    // Every candidate now has a verdict and no error remains.
    expect(res.verdicts).toHaveLength(candidates.length);
    expect(res.run.verdictCounts?.error).toBe(0);
    const after = loadHauntRun(dir, run.hauntId);
    expect(after?.verdicts).toHaveLength(candidates.length);
    expect(after?.errors).toEqual({});
  });

  it("a run whose candidates ALL errored is still unfinished (findLatestUnfinishedRun)", () => {
    const { run, candidates, runDir } = seedRun();
    const errorLines = candidates.map((c) =>
      JSON.stringify({ candidateId: c.id, error: "investigator crashed: simulated", costUsd: 0 })
    );
    fs.writeFileSync(path.join(runDir, "verdicts.jsonl"), errorLines.join("\n") + "\n");
    expect(findLatestUnfinishedRun(dir)).toBe(run.hauntId);
  });
});
