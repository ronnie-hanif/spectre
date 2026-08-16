import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { gateWrite, runTool } from "../tools";

const tmpDirs: string[] = [];

function tmpProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-agent-"));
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

describe("tools", () => {
  it("read returns numbered lines", () => {
    const dir = tmpProject();
    fs.writeFileSync(path.join(dir, "a.ts"), "const x = 1;\n");
    const result = runTool("read", { path: "a.ts" }, { projectDir: dir });
    expect(result.ok).toBe(true);
    expect(result.output).toContain("const x = 1;");
  });

  it("write creates a clean file when scanner is healthy", () => {
    const dir = tmpProject();
    const result = runTool(
      "write",
      { path: "ok.ts", content: "export const ok = true;\n" },
      { projectDir: dir }
    );
    expect(result.ok).toBe(true);
    expect(result.blocked).not.toBe(true);
    expect(fs.readFileSync(path.join(dir, "ok.ts"), "utf8")).toContain("ok = true");
  });

  it("gateWrite blocks known eval vuln content", () => {
    const dir = tmpProject();
    const gate = gateWrite(
      dir,
      "vuln.ts",
      "export function go(q: string) { return eval(q) }\n"
    );
    expect(gate.scannerError).toBeUndefined();
    expect(gate.blocked).toBe(true);
    expect(gate.findings.length).toBeGreaterThan(0);
    expect(gate.findings.some((f) => /eval/i.test(f.rule) || /eval/i.test(f.title))).toBe(
      true
    );
  });

  it("write tool blocks vuln content and does not create the file", () => {
    const dir = tmpProject();
    const result = runTool(
      "write",
      {
        path: "bad.ts",
        content: "export function go(q: string) { return eval(q) }\n",
      },
      { projectDir: dir }
    );
    expect(result.ok).toBe(false);
    expect(result.blocked).toBe(true);
    expect(result.output).toMatch(/WRITE BLOCKED/);
    expect(fs.existsSync(path.join(dir, "bad.ts"))).toBe(false);
  });

  it("gateWrite reports structure for clean content", () => {
    const dir = tmpProject();
    const safe = gateWrite(dir, "safe.ts", "export const a = 1;\n");
    expect(safe.blocked).toBe(false);
    expect(safe.scannerError).toBeUndefined();
    expect(Array.isArray(safe.findings)).toBe(true);
  });

  it("scan tool reports findings for a vulnerable file", () => {
    const dir = tmpProject();
    fs.writeFileSync(
      path.join(dir, "vuln.ts"),
      "export function go(q: string) { return eval(q) }\n"
    );
    const result = runTool("scan", { path: "vuln.ts" }, { projectDir: dir });
    expect(result.ok).toBe(true);
    expect(result.output).toContain("spectre.eval-user-input");
    expect(result.output).toMatch(/critical/);
  });

  it("scan tool reports clean for a safe file", () => {
    const dir = tmpProject();
    fs.writeFileSync(path.join(dir, "ok.ts"), "export const ok = true;\n");
    const result = runTool("scan", { path: "ok.ts" }, { projectDir: dir });
    expect(result.ok).toBe(true);
    expect(result.output).toContain("clean");
  });
});
