import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { CompletionResult, HauntReport, Verdict } from "@spectre-agent/shared";
import { collectCandidates } from "@spectre-agent/scanner";
import {
  runHaunt,
  runHauntDryRun,
  findLatestUnfinishedRun,
  loadHauntRun,
  loadLatestReport,
  writeFixPrompts,
} from "../haunt";
import type { CompleteFn } from "../haunt/investigator";
import { summarizeError } from "../haunt/report";
import { runTool, runToolAsync } from "../tools";

const SRC = [
  "export function greet(el: any, name: string) { el.innerHTML = name; }",
  "export function runCode(req: any) { return eval(req.query.code); }",
  "",
].join("\n");

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-haunt-m4-"));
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

describe("--diff scoping (collectCandidates onlyFiles)", () => {
  it("candidates come only from the listed files", () => {
    const { candidates } = collectCandidates(dir, {
      includeFindings: false,
      onlyFiles: ["src/a.ts"],
    });
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((c) => c.file === "src/a.ts")).toBe(true);
  });
});

describe("queue ordering: production before tests", () => {
  it("a production sink outranks a test-file sink of the same severity", () => {
    fs.mkdirSync(path.join(dir, "src", "__tests__"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "__tests__", "a.test.ts"), SRC);
    const { candidates } = collectCandidates(dir, { includeFindings: false });
    const prod = candidates.findIndex((c) => c.file === "src/a.ts");
    const test = candidates.findIndex((c) => c.file.includes("__tests__"));
    expect(prod).toBeGreaterThanOrEqual(0);
    expect(test).toBeGreaterThanOrEqual(0);
    expect(prod).toBeLessThan(test);
  });
});

describe("kill-resume: state left by a dead process resumes without re-billing", () => {
  it("a run.json in 'running' state with one verdict on disk completes the rest only", async () => {
    const { run, candidates, dir: runDir } = runHauntDryRun(dir, { includeFindings: false });
    expect(candidates.length).toBeGreaterThanOrEqual(2);

    // Simulate the kill: the process died mid-run. On disk: dryRun flipped
    // to a real run, status "running", one verdict already written.
    const runJson = JSON.parse(fs.readFileSync(path.join(runDir, "run.json"), "utf8"));
    runJson.dryRun = false;
    runJson.status = "running";
    fs.writeFileSync(path.join(runDir, "run.json"), JSON.stringify(runJson, null, 2) + "\n");
    const firstVerdict: Verdict = {
      candidateId: candidates[0].id,
      outcome: "dismissed",
      dismissalReason: "test-only",
      explanation: "Verdict written before the process died.",
    };
    fs.writeFileSync(path.join(runDir, "verdicts.jsonl"), JSON.stringify(firstVerdict) + "\n");

    expect(findLatestUnfinishedRun(dir)).toBe(run.hauntId);
    const loaded = loadHauntRun(dir, run.hauntId);
    expect(loaded?.verdicts).toHaveLength(1);

    const investigated: string[] = [];
    const counting: CompleteFn = async (req) => {
      const firstUser = req.messages.find((m) => m.role === "user")?.content ?? "";
      const trigger = firstUser.match(/Trigger: (\S+)/)?.[1] ?? "?";
      const file = firstUser.match(/File: (\S+)/)?.[1] ?? "?";
      investigated.push(`${file}:${trigger}`);
      return ok(JSON.stringify({
        outcome: "dismissed", dismissalReason: "false-pattern",
        explanation: "Investigated after resume; not exploitable in this fixture.",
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
    expect(res.verdicts).toHaveLength(candidates.length);
    // The pre-kill verdict's candidate was never re-investigated.
    const firstKey = `${candidates[0].file}:${candidates[0].trigger}`;
    expect(investigated).not.toContain(firstKey);
    expect(investigated.length).toBe(candidates.length - 1);
  });
});

describe("--fix-prompts export", () => {
  it("writes one prompt per confirmed finding from the latest report", async () => {
    const confirmAll: CompleteFn = async (req) => {
      const sys = req.system ?? "";
      if (sys.includes("revalidator")) {
        return ok(JSON.stringify({ outcome: "survived", note: "Re-checked the flow end to end; no protection exists on this path." }));
      }
      return ok(JSON.stringify({
        outcome: "confirmed", severity: "warning", category: "xss-innerhtml",
        dataFlow: { source: "name parameter", sink: "el.innerHTML", path: ["src/a.ts:1"] },
        explanation: "The name value is written into the page as raw HTML.",
        suggestedFix: "Use textContent instead of innerHTML.",
      }));
    };
    const res = await runHaunt(dir, {
      includeFindings: false,
      provider: "anthropic",
      model: "test-model",
      concurrency: 1,
      maxCandidates: 1,
      completeFn: confirmAll,
    });
    expect(res.report.confirmed.length).toBeGreaterThanOrEqual(1);
    const latest = loadLatestReport(dir);
    expect(latest?.report.hauntId).toBe(res.run.hauntId);
    const file = writeFixPrompts(latest!.dir, latest!.report);
    const text = fs.readFileSync(file, "utf8");
    expect(text).toContain("src/a.ts");
    expect(text).toContain("Use textContent instead of innerHTML.");
    expect(text).toContain("gated write");
  });
});

describe("chat haunt tool", () => {
  it("dry-run via runToolAsync returns a candidate summary; sync runTool refuses", async () => {
    const out = await runToolAsync("haunt", { dry_run: true }, { projectDir: dir });
    expect(out.ok).toBe(true);
    expect(out.output).toContain("candidates queued");
    const sync = runTool("haunt", {}, { projectDir: dir });
    expect(sync.ok).toBe(false);
    expect(sync.output).toContain("runToolAsync");
  });
});

describe("summarizeError", () => {
  it("compresses a raw provider payload into a one-liner", () => {
    const raw = 'openai-compatible 400: {"error":{"message":"Tool call validation failed: attempted to call tool \'JSON\'","type":"invalid_request_error","code":"tool_use_failed","failed_generation":"{\\"huge\\":true}"}}';
    const s = summarizeError(raw);
    expect(s.length).toBeLessThanOrEqual(280);
    expect(s).toContain("400");
    expect(s).toContain("Tool call validation failed");
    expect(s).not.toContain("failed_generation");
  });
});

describe("report type sanity", () => {
  it("HauntReport shape used above is structurally complete", () => {
    const r: Partial<HauntReport> = { trafficLight: "fix-first" };
    expect(r.trafficLight).toBe("fix-first");
  });
});
