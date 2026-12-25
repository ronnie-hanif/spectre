import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  beginAdaptiveWorkflow,
  classifyTaskComplexity,
  compressToolOutput,
  CCR_DIRECT_MAX,
  CCR_TRUNCATE_MAX,
  createHarnessState,
  effectForChangeRisk,
  classifyChangeRisk,
  harnessTax,
  createPerfMetrics,
  phaseAllowsProductWrite,
} from "../harness";
import { PermissionManager } from "../permissions";
import { validatePreWrite } from "../harness/validate-pre";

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

function tmpProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-lh-"));
  tmpDirs.push(dir);
  return dir;
}

describe("task routing", () => {
  it("classifies tiny tasks", () => {
    expect(classifyTaskComplexity("fix typo in README")).toBe("tiny");
    expect(classifyTaskComplexity("format this file")).toBe("tiny");
  });

  it("classifies complex/high-risk tasks", () => {
    expect(classifyTaskComplexity("change the authorization model")).toBe("complex");
    expect(classifyTaskComplexity("add oauth login")).toBe("complex");
    expect(classifyTaskComplexity("write a database migration")).toBe("complex");
  });

  it("classifies standard otherwise", () => {
    expect(classifyTaskComplexity("fix the null handling bug in users.ts")).toBe(
      "standard"
    );
  });
});

describe("adaptive workflow", () => {
  it("tiny task proceeds without formal plan (chat + planApproved)", () => {
    const dir = tmpProject();
    const harness = createHarnessState();
    const t = beginAdaptiveWorkflow(dir, harness, "tiny", "fix typo in docs");
    expect(t.phase).toBe("chat");
    expect(t.planApproved).toBe(true);
    expect(harness.planApproved).toBe(true);
    expect(phaseAllowsProductWrite(harness)).toBe(true);
  });

  it("standard task advances into implementation-capable chat", () => {
    const dir = tmpProject();
    const harness = createHarnessState();
    const t = beginAdaptiveWorkflow(
      dir,
      harness,
      "standard",
      "fix null handling in src/users.ts"
    );
    expect(t.phase).toBe("chat");
    expect(harness.planApproved).toBe(true);
    expect(phaseAllowsProductWrite(harness)).toBe(true);
  });

  it("complex/high-risk requires research (writes blocked until approve)", () => {
    const dir = tmpProject();
    const harness = createHarnessState();
    const t = beginAdaptiveWorkflow(
      dir,
      harness,
      "complex",
      "change the authorization model for project access"
    );
    expect(t.phase).toBe("research");
    expect(harness.phase).toBe("research");
    expect(harness.planApproved).toBe(false);
    expect(phaseAllowsProductWrite(harness)).toBe(false);

    const pre = validatePreWrite(dir, "src/auth.ts", harness);
    expect(pre.ok).toBe(false);
    expect(pre.code).toBe("phase_gate");
  });
});

describe("risk-based permissions", () => {
  it("Cautious/Balanced/Autopilot map change risk correctly", () => {
    expect(effectForChangeRisk("cautious", "low")).toBe("allow");
    expect(effectForChangeRisk("cautious", "medium")).toBe("ask");
    expect(effectForChangeRisk("cautious", "high")).toBe("ask");

    expect(effectForChangeRisk("balanced", "low")).toBe("allow");
    expect(effectForChangeRisk("balanced", "medium")).toBe("allow");
    expect(effectForChangeRisk("balanced", "high")).toBe("ask");

    expect(effectForChangeRisk("autopilot", "low")).toBe("allow");
    expect(effectForChangeRisk("autopilot", "medium")).toBe("allow");
    expect(effectForChangeRisk("autopilot", "high")).toBe("allow");
  });

  it("PermissionManager uses path risk for write/edit", () => {
    const bal = new PermissionManager("balanced");
    expect(bal.effectFor("write", "README.md")).toBe("allow");
    expect(bal.effectFor("write", "src/users.ts")).toBe("allow");
    expect(bal.effectFor("write", "src/auth/login.ts")).toBe("ask");

    const caut = new PermissionManager("cautious");
    expect(caut.effectFor("write", "README.md")).toBe("allow");
    expect(caut.effectFor("write", "src/users.ts")).toBe("ask");

    const auto = new PermissionManager("autopilot");
    expect(auto.effectFor("write", "src/auth/login.ts")).toBe("allow");
    // hard bash boundaries remain
    expect(auto.effectFor("bash", "git push origin main")).toBe("ask");
    expect(auto.effectFor("bash", "rm -rf /")).toBe("ask");
  });

  it("classifies change risk for paths", () => {
    expect(classifyChangeRisk("write", "docs/guide.md")).toBe("low");
    expect(classifyChangeRisk("write", "src/app.ts")).toBe("medium");
    expect(classifyChangeRisk("edit", "src/auth/rbac.ts")).toBe("high");
  });
});

describe("lazy CCR", () => {
  it("small tool outputs bypass CCR (direct tier)", () => {
    const r = compressToolOutput("bash", "exit 0\nok\n");
    expect(r.tier).toBe("direct");
    expect(r.cached).toBe(false);
    expect(r.compressed).toContain("ok");
  });

  it("mid-size outputs truncate without cache_id", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-mid-"));
    tmpDirs.push(dir);
    const raw = "x".repeat(CCR_DIRECT_MAX + 1000);
    const r = compressToolOutput("bash", raw, { runDir: dir, toolCallId: "mid1" });
    expect(r.tier).toBe("truncate");
    expect(r.cached).toBe(false);
    expect(r.compressed.length).toBeLessThan(raw.length);
  });

  it("large outputs produce cache_id", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-big-"));
    tmpDirs.push(dir);
    const lines = Array.from(
      { length: 3000 },
      (_, i) => `src/file${i % 50}.ts:${i}:hit line with enough padding ${i}`
    );
    const raw = lines.join("\n");
    expect(Buffer.byteLength(raw, "utf8")).toBeGreaterThan(CCR_TRUNCATE_MAX);
    const r = compressToolOutput("grep", raw, { runDir: dir, toolCallId: "big-grep" });
    expect(r.tier).toBe("ccr");
    expect(r.cached).toBe(true);
    expect(r.cacheId).toBeTruthy();
    expect(r.compressed).toMatch(/CCR:/);
  });
});

describe("perf / harness tax", () => {
  it("computes harness tax from local metrics", () => {
    const m = createPerfMetrics();
    m.scannerLatencyMs = 100;
    m.verificationTimeMs = 100;
    m.permissionPrompts = 2;
    const tax = harnessTax(m);
    expect(tax).toBeGreaterThanOrEqual(0);
    expect(tax).toBeLessThanOrEqual(1);
  });
});
