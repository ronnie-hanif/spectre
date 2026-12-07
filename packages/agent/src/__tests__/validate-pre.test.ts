import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createHarnessState,
  ensureSpecDir,
  normalizeScopeGlob,
  validatePreWrite,
} from "../harness";

const tmpDirs: string[] = [];

function tmpProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-vpre-"));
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

describe("validatePreWrite", () => {
  it("blocks product writes in research phase", () => {
    const dir = tmpProject();
    const state = createHarnessState();
    state.phase = "research";
    state.specDir = ensureSpecDir(dir, "feat");
    const r = validatePreWrite(dir, "src/app.ts", state);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("phase_gate");
  });

  it("allows planning artifacts in research", () => {
    const dir = tmpProject();
    const state = createHarnessState();
    state.phase = "research";
    state.specDir = ensureSpecDir(dir, "feat");
    const r = validatePreWrite(dir, path.join(state.specDir!, "research.md"), state);
    expect(r.ok).toBe(true);
  });

  it("enforces scope globs during implement", () => {
    const dir = tmpProject();
    const state = createHarnessState();
    state.phase = "implement";
    state.allowMainWrites = true; // non-git tmp dir is fail-closed protected without this
    state.scopeGlobs = [normalizeScopeGlob("packages/agent/**")];
    expect(validatePreWrite(dir, "packages/agent/src/x.ts", state).ok).toBe(true);
    const out = validatePreWrite(dir, "packages/cli/src/x.ts", state);
    expect(out.ok).toBe(false);
    expect(out.code).toBe("scope_gate");
  });

  it("normalizes bare dir scopes", () => {
    expect(normalizeScopeGlob("packages/agent")).toBe("packages/agent/**");
    expect(normalizeScopeGlob("src/")).toBe("src/**");
  });
});
