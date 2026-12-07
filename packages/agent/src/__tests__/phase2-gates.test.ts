import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { createHarnessState, enforceDoneClaim, isProtectedBranch, runVerify, validatePreWrite } from "../harness";
import { gateWrite, runTool } from "../tools";

const tmpDirs: string[] = [];
const fakeBins: string[] = [];

function tmpProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-p2-"));
  tmpDirs.push(dir);
  return dir;
}

function writeFakeBin(name: string, body: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-bin-"));
  tmpDirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, body, { mode: 0o755 });
  fakeBins.push(file);
  return file;
}

afterEach(() => {
  delete process.env.SPECTRE_SEMGREP_BIN;
  delete process.env.SPECTRE_GIT_BIN;
  for (const d of tmpDirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  tmpDirs.length = 0;
});

describe("P0-1 Semgrep fail-closed in gateWrite", () => {
  it("blocks write when Semgrep spawn fails and names Semgrep", () => {
    const dir = tmpProject();
    process.env.SPECTRE_SEMGREP_BIN = path.join(dir, "no-such-semgrep-binary");
    const gate = gateWrite(dir, "src/a.ts", "export const a = 1;\n");
    expect(gate.blocked).toBe(true);
    expect(gate.scannerError).toMatch(/Semgrep/i);
    expect(gate.findings).toHaveLength(0);

    const write = runTool(
      "write",
      { path: "src/a.ts", content: "export const a = 1;\n" },
      { projectDir: dir }
    );
    expect(write.ok).toBe(false);
    expect(write.blocked).toBe(true);
    expect(write.output).toMatch(/Semgrep/i);
    expect(fs.existsSync(path.join(dir, "src/a.ts"))).toBe(false);
  });

  it("blocks write when Semgrep returns empty stdout", () => {
    const dir = tmpProject();
    const bin = writeFakeBin(
      "semgrep-empty",
      "#!/bin/sh\n# empty stdout — fail-closed\nexit 0\n"
    );
    process.env.SPECTRE_SEMGREP_BIN = bin;
    const gate = gateWrite(dir, "empty.ts", "export {};\n");
    expect(gate.blocked).toBe(true);
    expect(gate.scannerError).toMatch(/Semgrep/i);
    expect(gate.scannerError).toMatch(/empty stdout/i);
  });

  it("blocks write when Semgrep stdout is not valid JSON", () => {
    const dir = tmpProject();
    const bin = writeFakeBin(
      "semgrep-badjson",
      "#!/bin/sh\necho 'not-json-at-all'\nexit 0\n"
    );
    process.env.SPECTRE_SEMGREP_BIN = bin;
    const gate = gateWrite(dir, "badjson.ts", "export {};\n");
    expect(gate.blocked).toBe(true);
    expect(gate.scannerError).toMatch(/Semgrep/i);
    expect(gate.scannerError).toMatch(/JSON|valid/i);
  });
});

describe("P0-2 protected branch fail-closed", () => {
  it("treats git unavailable as protected and blocks product writes", () => {
    const dir = tmpProject();
    process.env.SPECTRE_GIT_BIN = path.join(dir, "missing-git");
    expect(isProtectedBranch(dir)).toBe(true);

    const harness = createHarnessState();
    harness.phase = "implement";
    harness.planApproved = true;
    harness.allowMainWrites = false;
    const blocked = validatePreWrite(dir, "src/x.ts", harness);
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe("main_branch");

    harness.allowMainWrites = true;
    const allowed = validatePreWrite(dir, "src/x.ts", harness);
    expect(allowed.ok).toBe(true);
  });
});

describe("P0-3 bash policy floor inside toolBash", () => {
  it("blocks direct runTool('bash') destructive command without permissionCleared", () => {
    const dir = tmpProject();
    const marker = path.join(dir, "should-not-delete.txt");
    fs.writeFileSync(marker, "keep\n");
    const r = runTool(
      "bash",
      { command: "rm -rf should-not-delete.txt" },
      { projectDir: dir }
    );
    expect(r.ok).toBe(false);
    expect(r.blocked).toBe(true);
    expect(r.output).toMatch(/REQUIRES APPROVAL|BLOCKED|destructive/i);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it("allows destructive bash only after permissionCleared", () => {
    const dir = tmpProject();
    const marker = path.join(dir, "ok-to-delete.txt");
    fs.writeFileSync(marker, "x\n");
    const r = runTool(
      "bash",
      { command: "rm -f ok-to-delete.txt" },
      { projectDir: dir, permissionCleared: true }
    );
    expect(r.blocked).not.toBe(true);
    expect(fs.existsSync(marker)).toBe(false);
  });
});

describe("P1-8 / P1-6 verify incomplete + Done hard block", () => {
  it("missing typecheck command yields VERIFY INCOMPLETE, not PASS", () => {
    const dir = tmpProject();
    fs.writeFileSync(path.join(dir, "ok.ts"), "export const x = 1;\n");
    const v = runVerify(dir);
    expect(v.typecheck.ran).toBe(false);
    expect(v.typecheck.ok).toBe(false);
    expect(v.ok).toBe(false);
    expect(v.incomplete).toBe(true);
    expect(v.summary).toMatch(/VERIFY INCOMPLETE/);
  });

  it("mechanically overrides Done claim when verify is incomplete", () => {
    const dir = tmpProject();
    fs.writeFileSync(path.join(dir, "ok.ts"), "export const x = 1;\n");
    const v = runVerify(dir);
    const enforced = enforceDoneClaim("## Done\n\nAll tasks completed.", v);
    expect(enforced.blocked).toBe(true);
    expect(enforced.content).toMatch(/Done claim blocked/i);
    expect(enforced.content).toMatch(/VERIFY INCOMPLETE|verify is not PASS/i);
  });

  it("allows Done claim only when verify ok", () => {
    const enforced = enforceDoneClaim("## Done\n\nShipped.", {
      scan: { ran: true, critical: 0, warning: 0, info: 0, ok: true, summary: "scan: ok" },
      typecheck: { ran: true, ok: true, command: "tsc", summary: "typecheck: ok" },
      ok: true,
      summary: "VERIFY PASS\nscan: ok\ntypecheck: ok",
      checkedAt: new Date().toISOString(),
    });
    expect(enforced.blocked).toBe(false);
    expect(enforced.content).toMatch(/^## Done/);
  });
});
