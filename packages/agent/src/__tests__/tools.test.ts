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

  it("write creates a clean file", () => {
    const dir = tmpProject();
    const result = runTool(
      "write",
      { path: "ok.ts", content: "export const ok = true;\n" },
      { projectDir: dir }
    );
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(dir, "ok.ts"), "utf8")).toContain("ok = true");
  });

  it("write is blocked (fail-closed) when semgrep is unavailable", () => {
    const dir = tmpProject();
    const savedPath = process.env.PATH;
    process.env.PATH = "";
    try {
      const gate = gateWrite(dir, "ok.ts", "export const ok = true;\n");
      expect(gate.blocked).toBe(true);
      expect(gate.scannerError).toMatch(/semgrep not found/);

      const result = runTool("write", { path: "ok.ts", content: "export const ok = true;\n" }, { projectDir: dir });
      expect(result.ok).toBe(false);
      expect(fs.existsSync(path.join(dir, "ok.ts"))).toBe(false);
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("gateWrite reports structure", () => {
    const dir = tmpProject();
    const safe = gateWrite(dir, "safe.ts", "export const a = 1;\n");
    expect(safe).toHaveProperty("blocked");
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
