import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { PermissionPreset } from "@spectre-agent/shared";

export interface SpectrePrefs {
  version: 1;
  /** Last chosen permission preset — reused on next launch. */
  lastPreset?: PermissionPreset;
}

function configDir(): string {
  if (process.env.SPECTRE_CONFIG_DIR) {
    return path.resolve(process.env.SPECTRE_CONFIG_DIR);
  }
  return path.join(os.homedir(), ".config", "spectre");
}

export function prefsPath(): string {
  return path.join(configDir(), "prefs.json");
}

function readPrefs(): SpectrePrefs {
  try {
    const p = prefsPath();
    if (!fs.existsSync(p)) return { version: 1 };
    const raw = JSON.parse(fs.readFileSync(p, "utf8")) as SpectrePrefs;
    return { version: 1, lastPreset: raw.lastPreset };
  } catch {
    return { version: 1 };
  }
}

function writePrefs(prefs: SpectrePrefs): void {
  const dir = configDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(prefsPath(), JSON.stringify(prefs, null, 2), { mode: 0o600 });
}

export function loadLastPreset(): PermissionPreset | null {
  const p = readPrefs().lastPreset;
  if (p === "cautious" || p === "balanced" || p === "autopilot") return p;
  return null;
}

export function saveLastPreset(preset: PermissionPreset): void {
  const prefs = readPrefs();
  prefs.lastPreset = preset;
  writePrefs(prefs);
}
