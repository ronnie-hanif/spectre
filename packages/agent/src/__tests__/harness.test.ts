import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createHarnessState,
  ensureSpecDir,
  isPlanningArtifact,
  loadSkills,
  phaseAllowsProductWrite,
} from "../harness";
import { runTool } from "../tools";

const tmpDirs: string[] = [];

function tmpProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-harness-"));
  tmpDirs.push(dir);
  return dir;
}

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

describe("harness skills", () => {
  it("loads spectre skills from packages/agent/skills", () => {
    const skills = loadSkills();
    const names = skills.map((s) => s.name).sort();
    expect(names).toContain("spectre-orchestrator");
    expect(names).toContain("spectre-research");
    expect(names).toContain("spectre-plan");
    expect(names).toContain("spectre-implement");
    expect(names).toContain("spectre-finish");
  });
});

describe("harness phase gates", () => {
  it("blocks product writes during research", () => {
    const dir = tmpProject();
    const harness = createHarnessState();
    harness.phase = "research";
    harness.specDir = ensureSpecDir(dir, "auth");

    const blocked = runTool(
      "write",
      { path: "src/app.ts", content: "export const x = 1;\n" },
      { projectDir: dir, harness }
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.output).toMatch(/VALIDATE_PRE|HARNESS BLOCKED/);

    const allowed = runTool(
      "write",
      {
        path: path.join(harness.specDir!, "research.md"),
        content: "# Research\n",
      },
      { projectDir: dir, harness }
    );
    expect(allowed.ok).toBe(true);
    expect(
      fs.existsSync(path.join(dir, harness.specDir!, "research.md"))
    ).toBe(true);
  });

  it("allows product writes during implement", () => {
    const harness = createHarnessState();
    harness.phase = "implement";
    harness.planApproved = true;
    expect(phaseAllowsProductWrite(harness)).toBe(true);
  });

  it("treats docs/specs as planning artifacts", () => {
    const dir = tmpProject();
    expect(isPlanningArtifact(dir, "docs/specs/2026-01-01-x/plan.md")).toBe(true);
    expect(isPlanningArtifact(dir, "src/index.ts")).toBe(false);
  });
});
