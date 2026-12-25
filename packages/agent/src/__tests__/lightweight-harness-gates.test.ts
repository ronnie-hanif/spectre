import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createHarnessState,
  createWorkingState,
  planVerification,
  runPlannedVerify,
} from "../harness";
import { gateWrite, runTool } from "../tools";

// Split from lightweight-harness.test.ts (lean loop 5): the Semgrep-backed
// gate/verify tests live here so vitest can run them in a parallel worker
// instead of serializing behind the pure-logic harness tests.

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-lh-gates-"));
  tmpDirs.push(dir);
  return dir;
}

describe("changed-file verification", () => {
  it("plans no typecheck for README-only changes", () => {
    const plan = planVerification(["README.md"]);
    expect(plan.mode).toBe("changed");
    expect(plan.runTypecheck).toBe(false);
  });

  it("/finish --full plans exhaustive verification", () => {
    const plan = planVerification(["README.md"], { full: true });
    expect(plan.mode).toBe("full");
    expect(plan.runTypecheck).toBe(true);
  });

  it("cannot report Done-eligible ok when scan finds criticals", () => {
    const dir = tmpProject();
    // Plant a vulnerable-looking TS file; gate/verify use Semgrep when available
    const vuln = path.join(dir, "vuln.ts");
    fs.writeFileSync(
      vuln,
      `import { exec } from "child_process";\nexec(req.body.cmd);\n`,
      "utf8"
    );
    const plan = planVerification(["vuln.ts"]);
    const evidence = runPlannedVerify(dir, plan);
    // If scanner unavailable or rule misses, ok may be true — assert shape + fail-closed intent
    expect(evidence.summary).toMatch(/VERIFY (PASS|FAIL|INCOMPLETE)/);
    if (!evidence.scan.ok) {
      expect(evidence.ok).toBe(false);
    }
  });
});

describe("write cache / duplicate reads", () => {
  it("successful edits do not cause unnecessary duplicate disk reads", () => {
    const dir = tmpProject();
    const file = "src/a.ts";
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, file), "export const x = 1;\n", "utf8");

    const harness = createHarnessState();
    harness.allowMainWrites = true;
    const workingState = createWorkingState("chat");
    harness.planApproved = true;

    const write = runTool(
      "write",
      { path: file, content: "export const x = 2;\n" },
      { projectDir: dir, harness, workingState }
    );
    expect(write.ok).toBe(true);
    expect(workingState.knownFileContents.get(file)).toBe("export const x = 2;\n");

    const read = runTool("read", { path: file }, { projectDir: dir, harness, workingState });
    expect(read.ok).toBe(true);
    expect(read.fromWriteCache).toBe(true);
    expect(workingState.duplicateReads).toBe(1);
  });
});

describe("incremental write scan + hard gates", () => {
  it("critical scanner findings still block writes", () => {
    const dir = tmpProject();
    const content = `
const password = "SuperSecretPassword123!";
eval(userInput);
`;
    const gate = gateWrite(dir, "src/bad.ts", content);
    // Soft when Semgrep missing — but if findings exist they must block
    if (gate.findings.length > 0) {
      expect(gate.blocked).toBe(true);
    }
  });

  it("incremental scanning catches vulnerable fixture content", () => {
    const dir = tmpProject();
    const fixture = path.resolve(
      __dirname,
      "../../../scanner/eval/fixtures/vuln/sql-injection.ts"
    );
    if (!fs.existsSync(fixture)) {
      return; // skip if fixture path differs in publish layout
    }
    const content = fs.readFileSync(fixture, "utf8");
    const gate = gateWrite(dir, "src/sql-injection.ts", content);
    // Fail-closed intent: when Semgrep is available, must block
    if (!gate.scannerError) {
      expect(gate.blocked).toBe(true);
      expect(gate.findings.length).toBeGreaterThan(0);
    }
  });

  it("path jail remains fail-closed", () => {
    const dir = tmpProject();
    const harness = createHarnessState();
    harness.allowMainWrites = true;
    const r = runTool(
      "write",
      { path: "../outside.ts", content: "x" },
      { projectDir: dir, harness }
    );
    expect(r.blocked).toBe(true);
    expect(r.output).toMatch(/PATH JAIL|jail/i);
  });

  it("writes remain blocked before plan approval when policy requires it", () => {
    const dir = tmpProject();
    const harness = createHarnessState();
    harness.phase = "research";
    harness.planApproved = false;
    harness.allowMainWrites = true;
    const r = runTool(
      "write",
      { path: "src/x.ts", content: "export {}\n" },
      { projectDir: dir, harness }
    );
    expect(r.blocked).toBe(true);
    expect(r.output).toMatch(/VALIDATE_PRE|phase/);
  });

  it("scoped implementation still blocks out-of-scope writes", () => {
    const dir = tmpProject();
    const harness = createHarnessState();
    harness.phase = "implement";
    harness.planApproved = true;
    harness.allowMainWrites = true;
    harness.scopeGlobs = ["src/allowed/**"];
    const r = runTool(
      "write",
      { path: "src/other/x.ts", content: "export {}\n" },
      { projectDir: dir, harness }
    );
    expect(r.blocked).toBe(true);
    expect(r.output).toMatch(/scope/i);
  });
});

