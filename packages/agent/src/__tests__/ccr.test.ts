import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  compressToolOutput,
  retrieveCached,
  CCR_DIRECT_MAX,
  CCR_TRUNCATE_MAX,
} from "../harness/ccr";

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
    expect(r.tier).toBe("direct");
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

  it("mid-size grep truncates without cache", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    // Build payload strictly between DIRECT and TRUNCATE thresholds
    const target = Math.floor((CCR_DIRECT_MAX + CCR_TRUNCATE_MAX) / 2);
    const raw = ("line of tool output for mid-size CCR tier\n").repeat(
      Math.ceil(target / 40)
    ).slice(0, target);
    expect(Buffer.byteLength(raw, "utf8")).toBeGreaterThan(CCR_DIRECT_MAX);
    expect(Buffer.byteLength(raw, "utf8")).toBeLessThanOrEqual(CCR_TRUNCATE_MAX);
    const r = compressToolOutput("bash", raw, { runDir: dir, toolCallId: "call-mid1" });
    expect(r.compressed.length).toBeLessThan(raw.length);
    expect(r.cached).toBe(false);
    expect(r.tier).toBe("truncate");
  });

  it("large outputs produce CCR cache_id", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    const pad = "hit line with enough padding to grow bytes ".repeat(5);
    const lines = Array.from({ length: 2500 }, (_, i) => `src/f${i % 40}.ts:${i}:${pad}${i}`);
    const raw = lines.join("\n");
    expect(Buffer.byteLength(raw, "utf8")).toBeGreaterThan(CCR_TRUNCATE_MAX);
    const r = compressToolOutput("grep", raw, { runDir: dir, toolCallId: "call-grep-big" });
    expect(r.cached).toBe(true);
    expect(r.tier).toBe("ccr");
    expect(r.cacheId).toBeTruthy();
    const full = retrieveCached(dir, r.cacheId!);
    expect(full).toBe(raw);
    expect(r.compressed).toMatch(/CCR:/);
  });

  it("compresses large bash logs keeping errors (truncate tier under 40KB)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    const lines = [
      "exit 1",
      ...Array.from({ length: 400 }, (_, i) => `info line ${i} `.repeat(8)),
      "ERROR: something failed hard",
      ...Array.from({ length: 50 }, (_, i) => `tail ${i}`),
    ];
    const raw = lines.join("\n");
    const r = compressToolOutput("bash", raw, { runDir: dir, toolCallId: "bash1" });
    expect(r.compressed).toMatch(/ERROR/);
    expect(r.compressed.length).toBeLessThan(raw.length);
    if (Buffer.byteLength(raw, "utf8") > CCR_TRUNCATE_MAX) {
      expect(r.cached).toBe(true);
      expect(retrieveCached(dir, r.cacheId!)).toBe(raw);
    } else {
      expect(r.tier).toBe("truncate");
      expect(r.cached).toBe(false);
    }
  });

  it("rejects path traversal in retrieve id", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ccr-"));
    tmpDirs.push(dir);
    expect(retrieveCached(dir, "../etc/passwd")).toBeNull();
  });
});
