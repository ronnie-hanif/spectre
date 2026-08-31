import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLastPreset, prefsPath, saveLastPreset } from "../prefs";
import { ThinkingIndicator } from "../ui/thinking";

const tmpDirs: string[] = [];
const prevConfigDir = process.env.SPECTRE_CONFIG_DIR;

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-prefs-"));
  tmpDirs.push(dir);
  process.env.SPECTRE_CONFIG_DIR = dir;
});

afterEach(() => {
  for (const d of tmpDirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  tmpDirs.length = 0;
  if (prevConfigDir === undefined) delete process.env.SPECTRE_CONFIG_DIR;
  else process.env.SPECTRE_CONFIG_DIR = prevConfigDir;
});

describe("prefs", () => {
  it("returns null when no preset saved", () => {
    expect(loadLastPreset()).toBeNull();
  });

  it("persists and reloads last preset", () => {
    saveLastPreset("autopilot");
    expect(loadLastPreset()).toBe("autopilot");
    expect(fs.existsSync(prefsPath())).toBe(true);
  });

  it("ignores invalid preset values", () => {
    fs.writeFileSync(
      prefsPath(),
      JSON.stringify({ version: 1, lastPreset: "nope" })
    );
    expect(loadLastPreset()).toBeNull();
  });
});

describe("ThinkingIndicator", () => {
  it("start/stop are safe when stdout is not a TTY", () => {
    const t = new ThinkingIndicator();
    expect(() => {
      t.start("spectre › ");
      t.stop();
      t.stop();
    }).not.toThrow();
  });
});
