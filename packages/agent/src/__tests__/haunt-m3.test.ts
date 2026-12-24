import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { CompletionRequest, CompletionResult } from "@spectre-agent/shared";
import { runHaunt } from "../haunt";
import type { CompleteFn } from "../haunt/investigator";
import { validateRevalidation } from "../haunt/revalidator";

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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-haunt-m3-"));
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "api.ts"), API_TS);
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function result(content: string | null): CompletionResult {
  return {
    message: { role: "assistant", content },
    usage: { inputTokens: 1000, outputTokens: 500 },
    model: "test-model",
    provider: "anthropic",
  };
}

type Mode = "mixed" | "needs-human-hold" | "all-dismissed";

/** One completer playing both roles, split by the system prompt. */
function completer(mode: Mode, calls?: { investigator: number; revalidator: number }): CompleteFn {
  return async (req: CompletionRequest) => {
    const isRevalidator = (req.system ?? "").includes("revalidator");
    if (calls) calls[isRevalidator ? "revalidator" : "investigator"]++;
    const firstUser = req.messages.find((m) => m.role === "user")?.content ?? "";

    if (isRevalidator) {
      const claim = firstUser.match(/Claim: (\S+)/)?.[1] ?? "";
      if (claim.includes("idor")) {
        return result(JSON.stringify({
          outcome: "refuted",
          refutation: "Ownership check at src/api.ts:4 — the handler compares claims.sub to req.params.id before the lookup (investigator read the wrong build).",
          note: "Read the handler and the auth helper; the ownership comparison is present on the live path.",
        }));
      }
      return result(JSON.stringify({
        outcome: "survived",
        note: "Traced the flow again from the route; no escaping or validation exists on this path.",
      }));
    }

    const trigger = firstUser.match(/Trigger: (\S+)/)?.[1] ?? "";
    if (mode === "all-dismissed" || (mode === "needs-human-hold" && trigger !== "auth-handling")) {
      return result(JSON.stringify({
        outcome: "dismissed", dismissalReason: "false-pattern",
        explanation: "Reviewed the surrounding code; not exploitable in this fixture.",
      }));
    }
    if (trigger === "auth-handling") {
      if (mode === "needs-human-hold") {
        return result(JSON.stringify({
          outcome: "needs-human",
          explanation: "Whether this is reachable by non-admin users depends on deployment config that is not in the repo.",
        }));
      }
      return result(JSON.stringify({
        outcome: "confirmed", severity: "critical", category: "idor-missing-authorization",
        dataFlow: { source: "req.params.id", sink: "db.users.find", path: ["src/api.ts:4", "src/api.ts:5"] },
        explanation: "Any logged-in user can read any other user's record by changing the id in the URL.",
        suggestedFix: "Require claims.sub === req.params.id before the lookup.",
      }));
    }
    if (trigger === "innerhtml-sink") {
      return result(JSON.stringify({
        outcome: "confirmed", severity: "critical", category: "xss-innerhtml",
        dataFlow: { source: "name parameter", sink: "el.innerHTML", path: ["src/api.ts:10"] },
        explanation: "The name value is written into the page as raw HTML, so markup in it runs as code.",
        suggestedFix: "Use textContent instead of innerHTML.",
      }));
    }
    // code-exec → needs-human in mixed mode
    return result(JSON.stringify({
      outcome: "needs-human",
      explanation: "eval of request input is present, but whether this endpoint is deployed is not knowable from the repo.",
    }));
  };
}

const baseOpts = {
  includeFindings: false,
  provider: "anthropic" as const,
  model: "test-model",
  concurrency: 1,
};

describe("validateRevalidation", () => {
  it("refuted requires a file:line refutation", () => {
    expect(validateRevalidation({ outcome: "refuted", note: "seems safe to me honestly" }).ok).toBe(false);
    expect(validateRevalidation({ outcome: "refuted", refutation: "guard at src/auth.ts:9", note: "found the guard middleware" }).ok).toBe(true);
  });
});

describe("runHaunt M3 (revalidation + report)", () => {
  it("refuted finding lands in the appendix; survived critical → Serious problems", async () => {
    const res = await runHaunt(dir, { ...baseOpts, completeFn: completer("mixed") });
    expect(res.run.status).toBe("completed");
    expect(res.report.confirmed.map((f) => f.verdict.category)).toEqual(["xss-innerhtml"]);
    expect(res.report.refuted.map((f) => f.verdict.category)).toEqual(["idor-missing-authorization"]);
    expect(res.report.needsHuman).toHaveLength(1);
    expect(res.report.trafficLight).toBe("serious");
    const md = fs.readFileSync(path.join(res.dir, "report.md"), "utf8");
    expect(md).toContain("Serious problems");
    expect(md).toContain("Ownership check at src/api.ts:4");
    const findings = JSON.parse(fs.readFileSync(path.join(res.dir, "findings.json"), "utf8"));
    expect(findings.confirmed).toHaveLength(1);
    expect(findings.refuted).toHaveLength(1);
  });

  it("open needs-human holds the light at Fix before sharing (§14 decision 2)", async () => {
    const res = await runHaunt(dir, { ...baseOpts, completeFn: completer("needs-human-hold") });
    expect(res.report.confirmed).toHaveLength(0);
    expect(res.report.needsHuman.length).toBeGreaterThanOrEqual(1);
    expect(res.report.trafficLight).toBe("fix-first");
    const md = fs.readFileSync(path.join(res.dir, "report.md"), "utf8");
    expect(md).toContain("Fix before sharing");
  });

  it("all dismissed → Safe to share", async () => {
    const res = await runHaunt(dir, { ...baseOpts, completeFn: completer("all-dismissed") });
    expect(res.report.trafficLight).toBe("safe");
    expect(res.revalidations).toHaveLength(0);
  });

  it("resume of a completed run makes zero model calls and keeps the report", async () => {
    const first = await runHaunt(dir, { ...baseOpts, completeFn: completer("mixed") });
    const calls = { investigator: 0, revalidator: 0 };
    const second = await runHaunt(dir, {
      ...baseOpts,
      resume: first.run.hauntId,
      completeFn: completer("mixed", calls),
    });
    expect(calls.investigator + calls.revalidator).toBe(0);
    expect(second.report.trafficLight).toBe("serious");
    expect(second.verdicts).toHaveLength(3);
    expect(second.revalidations).toHaveLength(2);
  });
});

describe("runHaunt robustness (dogfood regression, Dec 23 2026)", () => {
  it("a completer that throws for one candidate errors that candidate only — the run completes", async () => {
    const throwing: CompleteFn = async (req) => {
      const firstUser = req.messages.find((m) => m.role === "user")?.content ?? "";
      if (firstUser.includes("innerhtml-sink")) throw new Error("openai-compatible 429: rate limit");
      return completer("all-dismissed")(req, {});
    };
    const res = await runHaunt(dir, { ...baseOpts, completeFn: throwing });
    expect(res.run.status).toBe("completed");
    expect(Object.keys(res.errors)).toHaveLength(1);
    expect(Object.values(res.errors)[0]).toContain("investigator crashed");
    expect(res.verdicts.length).toBeGreaterThanOrEqual(2);
    expect(res.report.errors).toHaveLength(1);
    // The errored candidate holds the light — an unchecked candidate is not "safe".
    expect(res.report.trafficLight).toBe("fix-first");
  });
});
