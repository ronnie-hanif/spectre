import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { PermissionPreset } from "@spectre/shared";

const CONFIG_DIR = path.join(os.homedir(), ".config", "spectre");
const PREFS_PATH = path.join(CONFIG_DIR, "preferences.json");

export interface SpectrePreferences {
  version: 1;
  permissionPreset?: PermissionPreset;
  updatedAt?: string;
}

function ensureConfigDir(): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
}

export function loadPreferences(): SpectrePreferences {
  if (!fs.existsSync(PREFS_PATH)) return { version: 1 };
  try {
    const raw = JSON.parse(fs.readFileSync(PREFS_PATH, "utf8")) as Partial<SpectrePreferences>;
    return {
      version: 1,
      permissionPreset: raw.permissionPreset,
      updatedAt: raw.updatedAt,
    };
  } catch {
    return { version: 1 };
  }
}

export function savePreferences(partial: Partial<SpectrePreferences>): SpectrePreferences {
  ensureConfigDir();
  const next: SpectrePreferences = {
    ...loadPreferences(),
    ...partial,
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(PREFS_PATH, JSON.stringify(next, null, 2) + "\n", {
    mode: 0o600,
  });
  return next;
}

export function getSavedPermissionPreset(): PermissionPreset | undefined {
  const p = loadPreferences().permissionPreset;
  if (p === "cautious" || p === "balanced" || p === "autopilot") return p;
  return undefined;
}

export function savePermissionPreset(preset: PermissionPreset): void {
  savePreferences({ permissionPreset: preset });
}
