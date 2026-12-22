import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { scanMany } from "../scan";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-many-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("scanMany (batched verify path)", () => {
  it("returns findings from multiple files in one call", () => {
    const a = path.join(dir, "a.ts");
    const b = path.join(dir, "b.ts");
    fs.writeFileSync(a, "const x = eval(userInput);\n");
    fs.writeFileSync(b, "el.innerHTML = userHtml;\n");
    const findings = scanMany([a, b]);
    const files = new Set(findings.map((f) => f.file));
    expect(files.has(a)).toBe(true);
    expect(files.has(b)).toBe(true);
    expect(findings.length).toBeGreaterThanOrEqual(2);
  });

  it("returns [] for no existing files", () => {
    expect(scanMany([path.join(dir, "nope.ts")])).toEqual([]);
    expect(scanMany([])).toEqual([]);
  });
});
