import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { compressToolOutput, retrieveCached } from "../harness/ccr";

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

describe("CCR compress", () => {
  it("passthrough for small outputs", () => {
    const r = compressToolOutput("bash", "exit 0\nok\n");
    expect(r.cached).toBe(false);
    expect(r.compressed).toContain("ok");
    expect(r.savingsRatio).toBe(0);
  });

  it("never compresses security block messages", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    const msg = "WRITE BLOCKED by Spectre security scan (1 finding(s))\nDo NOT claim";
    const r = compressToolOutput("write", msg, { runDir: dir });
    expect(r.compressed).toBe(msg);
    expect(r.cached).toBe(false);
  });

  it("never compresses VALIDATE_PRE messages", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    const msg =
      "VALIDATE_PRE blocked write to 'src/x.ts' in phase 'research'. Product code writes require /approve.";
    const big = msg + "\n" + "x".repeat(10_000);
    const r = compressToolOutput("write", big, { runDir: dir, toolCallId: "v1" });
    expect(r.cached).toBe(false);
    expect(r.compressed).toBe(big);
  });

  it("compresses large grep and stores CCR cache", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    const lines = Array.from({ length: 200 }, (_, i) => `src/f${i % 30}.ts:${i}:hit line ${i}`);
    const raw = lines.join("\n");
    const r = compressToolOutput("grep", raw, { runDir: dir, toolCallId: "call-grep1" });
    expect(r.compressed.length).toBeLessThan(raw.length);
    expect(r.cached).toBe(true);
    expect(r.cacheId).toBeTruthy();
    const full = retrieveCached(dir, r.cacheId!);
    expect(full).toBe(raw);
    expect(r.compressed).toMatch(/CCR:/);
  });

  it("compresses large bash logs keeping errors", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    const lines = [
      "exit 1",
      ...Array.from({ length: 400 }, (_, i) => `info line ${i}`),
      "ERROR: something failed hard",
      ...Array.from({ length: 50 }, (_, i) => `tail ${i}`),
    ];
    const raw = lines.join("\n");
    const r = compressToolOutput("bash", raw, { runDir: dir, toolCallId: "bash1" });
    expect(r.compressed).toMatch(/ERROR/);
    expect(r.compressed.length).toBeLessThan(raw.length);
    expect(retrieveCached(dir, r.cacheId!)).toBe(raw);
  });

  it("rejects path traversal in retrieve id", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    expect(retrieveCached(dir, "../etc/passwd")).toBeNull();
  });
});
