/** Banner wordmarks — Option A (ANSI Shadow) recommended; Option C for narrow terms. */

/**
 * Option A — ANSI Shadow (~63 cols).
 * Letters are single-space separated so SPECTRE (incl. both E's) stays readable
 * in README / proportional fonts where dense Unicode smushing collapses.
 */
export const LOGO_ANSI_SHADOW = [
  "███████╗ ██████╗  ███████╗ ██████╗  ████████╗ ██████╗  ███████╗",
  "██╔════╝ ██╔══██╗ ██╔════╝ ██╔════╝ ╚══██╔══╝ ██╔══██╗ ██╔════╝",
  "███████╗ ██████╔╝ █████╗   ██║         ██║    ██████╔╝ █████╗  ",
  "╚════██║ ██╔═══╝  ██╔══╝   ██║         ██║    ██╔══██╗ ██╔══╝  ",
  "███████║ ██║      ███████╗ ╚██████╗    ██║    ██║  ██║ ███████╗",
  "╚══════╝ ╚═╝      ╚══════╝ ╚═════╝     ╚═╝    ╚═╝  ╚═╝ ╚══════╝",
].join("\n");

/** Option B — Slant (~45 cols). Forward-leaning, lighter. */
export const LOGO_SLANT = [
  "   _____ ____  ______________________  ______",
  "  / ___// __ \\/ ____/ ____/_  __/ __ \\/ ____/",
  "  \\__ \\/ /_/ / __/ / /     / / / /_/ / __/   ",
  " ___/ / ____/ /___/ /___  / / / _, _/ /___   ",
  "/____/_/   /_____/\\____/ /_/ /_/ |_/_____/   ",
].join("\n");

/** Option C — Small (~31 cols). Quiet confidence for narrow / CI. */
export const LOGO_SMALL = [
  " ___ ___ ___ ___ _____ ___ ___ ",
  "/ __| _ \\ __/ __|_   _| _ \\ __|",
  "\\__ \\  _/ _| (__  | | |   / _| ",
  "|___/_| |___\\___| |_| |_|_\\___|",
].join("\n");

export type LogoStyle = "ansi" | "slant" | "small" | "auto";

export const SPECTRE_VERSION = "0.1.0";

export function pickLogoStyle(style: LogoStyle = "auto"): Exclude<LogoStyle, "auto"> {
  if (style !== "auto") return style;
  const cols = process.stdout.columns || 80;
  if (cols < 48) return "small";
  if (cols < 68) return "slant";
  return "ansi";
}

export function logoFor(style: LogoStyle = "auto"): string {
  switch (pickLogoStyle(style)) {
    case "slant":
      return LOGO_SLANT;
    case "small":
      return LOGO_SMALL;
    default:
      return LOGO_ANSI_SHADOW;
  }
}

/** @deprecated Use LOGO_ANSI_SHADOW / logoFor() */
export const SPECTRE_LOGO = LOGO_ANSI_SHADOW;
