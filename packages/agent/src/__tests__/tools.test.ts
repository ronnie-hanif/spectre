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
    // Fail-closed: Semgrep errors block writes and must name Semgrep
    if (result.ok) {
      expect(fs.readFileSync(path.join(dir, "ok.ts"), "utf8")).toContain("ok = true");
    } else {
      expect(result.blocked).toBe(true);
      expect(result.output).toMatch(/Semgrep|BLOCKED/i);
    }
  });

  it("gateWrite reports structure", () => {
    const dir = tmpProject();
    const safe = gateWrite(dir, "safe.ts", "export const a = 1;\n");
    expect(safe).toHaveProperty("blocked");
    expect(Array.isArray(safe.findings)).toBe(true);
    if (safe.scannerError) {
      expect(safe.blocked).toBe(true);
      expect(safe.scannerError).toMatch(/Semgrep/i);
    }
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
