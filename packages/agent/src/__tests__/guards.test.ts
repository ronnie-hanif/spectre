import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { jailPath } from "../harness/path-jail";
import { runTool } from "../tools";
import { runVerify } from "../harness/verify";

const tmpDirs: string[] = [];

function tmpProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-jail-"));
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

describe("path jail", () => {
  it("allows relative paths inside the workspace", () => {
    const dir = tmpProject();
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src", "a.ts"), "export {};\n");
    const j = jailPath(dir, "src/a.ts");
    expect(j.ok).toBe(true);
    if (j.ok) expect(j.relative).toBe(path.join("src", "a.ts"));
  });

  it("rejects parent traversal", () => {
    const dir = tmpProject();
    const j = jailPath(dir, "../outside.ts");
    expect(j.ok).toBe(false);
  });

  it("rejects absolute paths outside the workspace", () => {
    const dir = tmpProject();
    const j = jailPath(dir, "/etc/passwd");
    expect(j.ok).toBe(false);
  });

  it("blocks read tool on escaped paths", () => {
    const dir = tmpProject();
    const result = runTool("read", { path: "../../etc/passwd" }, { projectDir: dir });
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/PATH JAIL/);
  });

  it("blocks symlink escape when possible", () => {
    const dir = tmpProject();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-out-"));
    tmpDirs.push(outside);
    fs.writeFileSync(path.join(outside, "secret.txt"), "nope\n");
    const link = path.join(dir, "leak");
    try {
      fs.symlinkSync(outside, link);
    } catch {
      // some CI filesystems disallow symlinks — skip
      return;
    }
    const result = runTool(
      "read",
      { path: "leak/secret.txt" },
      { projectDir: dir }
    );
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/PATH JAIL/);
  });
});

describe("verify gate", () => {
  it("marks VERIFY INCOMPLETE when no typecheck command is detected", () => {
    const dir = tmpProject();
    fs.writeFileSync(path.join(dir, "ok.ts"), "export const x = 1;\n");
    const v = runVerify(dir);
    expect(v.scan.ok).toBe(true);
    expect(v.ok).toBe(false);
    expect(v.incomplete).toBe(true);
    expect(v.summary).toMatch(/VERIFY INCOMPLETE/);
  });
});
