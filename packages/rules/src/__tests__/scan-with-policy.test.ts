import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { scanWithPolicy } from "../scan-with-policy";

const tmpDirs: string[] = [];

function tmpProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-policy-"));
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

describe("scanWithPolicy", () => {
  it("blocks eval content via content target", () => {
    const dir = tmpProject();
    const policy = scanWithPolicy(dir, {
      kind: "content",
      path: "vuln.ts",
      content: "export function go(q: string) { return eval(q) }\n",
    });
    expect(policy.scannerError).toBeUndefined();
    expect(policy.blocked).toBe(true);
    expect(policy.blocking.length).toBeGreaterThan(0);
    expect(policy.blocking.some((f) => f.file === "vuln.ts")).toBe(true);
  });

  it("allows clean content", () => {
    const dir = tmpProject();
    const policy = scanWithPolicy(dir, {
      kind: "content",
      path: "ok.ts",
      content: "export const ok = true;\n",
    });
    expect(policy.scannerError).toBeUndefined();
    expect(policy.blocked).toBe(false);
    expect(policy.active).toHaveLength(0);
  });

  it("reports scannerError when semgrep is missing", () => {
    const dir = tmpProject();
    const prev = process.env.PATH;
    process.env.PATH = "/tmp/spectre-empty-path-no-semgrep";
    try {
      const policy = scanWithPolicy(dir, {
        kind: "content",
        path: "x.ts",
        content: "export const x = 1;\n",
      });
      expect(policy.blocked).toBe(true);
      expect(policy.scannerError).toMatch(/semgrep/i);
    } finally {
      process.env.PATH = prev;
    }
  });
});
