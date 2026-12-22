import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { CompletionRequest, CompletionResult } from "@spectre-agent/shared";
import { runHaunt, loadHauntRun } from "../haunt";
import { validateVerdict, extractVerdictJson } from "../haunt/verdict";
import type { CompleteFn } from "../haunt/investigator";

// ─── Fixture: mini-repo with planted issues ──────────────────────────────────
// src/api.ts: jwt.verify with no ownership check (IDOR-shaped), an eval sink,
// an innerHTML sink → 3 sink-pattern candidates (Semgrep skipped in tests).

const API_TS = [
  'import { jwt } from "./auth";',
  "",
  "export function getUser(req: any, res: any) {",
  "  const claims = jwt.verify(req.headers.authorization, SECRET);",
  "  const user = db.users.find((u: any) => u.id === req.params.id);",
  "  res.json(user);",
  "}",
  "",
  "export function runCode(req: any) { return eval(req.query.code); }",
  "export function greet(el: any, name: string) { el.innerHTML = name; }",
  "",
].join("\n");

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-haunt-m2-"));
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "api.ts"), API_TS);
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const jwtLine = API_TS.split("\n").findIndex((l) => l.includes("jwt.verify")) + 1;

function result(content: string | null, toolCalls?: CompletionResult["message"]["toolCalls"]): CompletionResult {
  return {
    message: { role: "assistant", content, toolCalls },
    usage: { inputTokens: 1000, outputTokens: 500 }, // $0.0105 at fallback rates
    model: "test-model",
    provider: "anthropic",
  };
}

/** Scripted investigator: reads the file for the auth candidate, then verdicts. */
function scriptedCompleter(seen: string[], opts: { garbage?: boolean } = {}): CompleteFn {
  return async (req: CompletionRequest) => {
    const firstUser = req.messages.find((m) => m.role === "user")?.content ?? "";
    const idMatch = firstUser.match(/Candidate: (\S+)/);
    const triggerMatch = firstUser.match(/Trigger: (\S+)/);
    const id = idMatch?.[1] ?? "?";
    const trigger = triggerMatch?.[1] ?? "?";
    const hasToolResult = req.messages.some((m) => m.role === "tool");
    seen.push(`${id}:${trigger}:${hasToolResult ? "verdict" : "first"}`);

    if (opts.garbage) return result("I looked at it and it seems fine, trust me.");

    if (trigger === "auth-handling" && !hasToolResult) {
      return result(null, [{ id: "t1", name: "read", arguments: { path: "src/api.ts" } }]);
    }
    if (trigger === "auth-handling") {
      return result(JSON.stringify({
        outcome: "confirmed",
        severity: "critical",
        category: "idor-missing-authorization",
        dataFlow: {
          source: "req.params.id (attacker-controlled URL parameter)",
          sink: "db.users.find returns any user's record",
          path: [`src/api.ts:${jwtLine}`, "src/api.ts:5", "src/api.ts:6"],
        },
        explanation: "The handler verifies the caller is logged in but never checks the requested user id belongs to them, so any logged-in user can read any other user's record by changing the id in the URL.",
        suggestedFix: "After jwt.verify, require claims.sub === req.params.id (or an admin role) before the lookup.",
      }));
    }
    return result(JSON.stringify({
      outcome: "dismissed",
      dismissalReason: "false-pattern",
      explanation: "Reviewed the surrounding code; the pattern is not exploitable in this fixture context.",
    }));
  };
}

const baseOpts = {
  includeFindings: false,
  provider: "anthropic" as const,
  model: "test-model",
  concurrency: 1,
};

describe("validateVerdict", () => {
  it("accepts a confirmed verdict with evidence", () => {
    const v = validateVerdict({
      outcome: "confirmed", severity: "warning", category: "xss",
      dataFlow: { source: "req", sink: "innerHTML", path: ["a.ts:1"] },
      explanation: "user input reaches innerHTML without escaping",
      suggestedFix: "use textContent",
    }, "hc_1");
    expect(v.ok).toBe(true);
  });
  it("rejects confirmed without a data-flow path (evidence rule)", () => {
    const v = validateVerdict({
      outcome: "confirmed", severity: "warning", category: "xss",
      explanation: "looks bad to me, honestly it does",
      suggestedFix: "fix it",
    }, "hc_1");
    expect(v.ok).toBe(false);
  });
  it("rejects dismissed without a reason code", () => {
    const v = validateVerdict({ outcome: "dismissed", explanation: "it is fine, really" }, "hc_1");
    expect(v.ok).toBe(false);
  });
  it("extracts JSON from fenced/prose responses", () => {
    const raw = extractVerdictJson('Here is my verdict:\n```json\n{"outcome":"needs-human","explanation":"cannot tell from here"}\n```');
    expect((raw as any)?.outcome).toBe("needs-human");
  });
});

describe("runHaunt (M2 investigator)", () => {
  it("confirms the planted IDOR with a data-flow path; writes verdicts; modifies nothing", async () => {
    const before = fs.readFileSync(path.join(dir, "src", "api.ts"), "utf8");
    const seen: string[] = [];
    const res = await runHaunt(dir, { ...baseOpts, completeFn: scriptedCompleter(seen) });
    expect(res.run.status).toBe("completed");
    expect(res.capped).toBe(false);
    const idor = res.verdicts.find((v) => v.outcome === "confirmed");
    expect(idor?.category).toBe("idor-missing-authorization");
    expect(idor?.dataFlow?.path.length).toBeGreaterThanOrEqual(2);
    expect(res.verdicts.filter((v) => v.outcome === "dismissed")).toHaveLength(2);
    expect(res.spendUsd).toBeGreaterThan(0);
    // verdicts persisted
    const loaded = loadHauntRun(dir, res.run.hauntId);
    expect(loaded?.verdicts).toHaveLength(3);
    // 0 writes: the only new files are Haunt's own state under .spectre/
    expect(fs.readFileSync(path.join(dir, "src", "api.ts"), "utf8")).toBe(before);
  });

  it("malformed verdicts are retried once, then recorded as errors", async () => {
    const seen: string[] = [];
    const res = await runHaunt(dir, { ...baseOpts, completeFn: scriptedCompleter(seen, { garbage: true }) });
    expect(res.run.status).toBe("completed");
    expect(res.verdicts).toHaveLength(0);
    expect(Object.keys(res.errors)).toHaveLength(3);
    expect(Object.values(res.errors)[0]).toContain("malformed verdict after one retry");
  });

  it("cost cap stops the run cleanly; resume finishes without re-billing", async () => {
    const seen1: string[] = [];
    const first = await runHaunt(dir, {
      ...baseOpts,
      maxCostUsd: 0.001,
      completeFn: scriptedCompleter(seen1),
    });
    expect(first.capped).toBe(true);
    expect(first.run.status).toBe("capped");
    const doneIds = new Set([
      ...first.verdicts.map((v) => v.candidateId),
      ...Object.keys(first.errors),
    ]);
    expect(doneIds.size).toBe(1);

    const seen2: string[] = [];
    const second = await runHaunt(dir, {
      ...baseOpts,
      resume: first.run.hauntId,
      maxCostUsd: 10,
      completeFn: scriptedCompleter(seen2),
    });
    expect(second.run.status).toBe("completed");
    expect(second.verdicts).toHaveLength(3);
    // resume never re-investigated the candidate finished in run 1
    for (const entry of seen2) {
      const id = entry.split(":")[0];
      expect(doneIds.has(id)).toBe(false);
    }
  });
});
