import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getSavedPermissionPreset,
  loadPreferences,
  savePermissionPreset,
} from "../preferences";

const CONFIG = path.join(os.homedir(), ".config", "spectre");
const PREFS = path.join(CONFIG, "preferences.json");
let backup: string | null = null;

afterEach(() => {
  if (backup !== null) {
    fs.mkdirSync(CONFIG, { recursive: true });
    fs.writeFileSync(PREFS, backup);
    backup = null;
  } else if (fs.existsSync(PREFS)) {
    try {
      fs.unlinkSync(PREFS);
    } catch {
      /* ignore */
    }
  }
});

describe("preferences", () => {
  it("persists permission preset", () => {
    if (fs.existsSync(PREFS)) backup = fs.readFileSync(PREFS, "utf8");
    else backup = null;
    try {
      if (fs.existsSync(PREFS)) fs.unlinkSync(PREFS);
    } catch {
      /* ignore */
    }

    expect(getSavedPermissionPreset()).toBeUndefined();
    savePermissionPreset("cautious");
    expect(getSavedPermissionPreset()).toBe("cautious");
    expect(loadPreferences().permissionPreset).toBe("cautious");
    savePermissionPreset("autopilot");
    expect(getSavedPermissionPreset()).toBe("autopilot");
  });
});
