import chalk from "chalk";

/**
 * Spectre terminal palette — aligned with the launch-banner mockup.
 * Mid-luminance greens stay readable on light and dark terminals.
 */
export const theme = {
  brand: (s: string) => chalk.hex("#1D9E75")(s),
  brandBright: (s: string) => chalk.hex("#5DCAA5")(s),
  accent: (s: string) => chalk.hex("#1D9E75").bold(s),
  muted: (s: string) => chalk.hex("#888780")(s),
  dim: (s: string) => chalk.hex("#5F5E5A")(s),
  success: (s: string) => chalk.hex("#1D9E75")(s),
  warn: (s: string) => chalk.hex("#D97706")(s),
  error: (s: string) => chalk.hex("#E24B4A")(s),
  you: (s: string) => chalk.hex("#5DCAA5").bold(s),
  border: (s: string) => chalk.hex("#5F5E5A")(s),
};

export type StatusKind = "ok" | "warn" | "error" | "idle" | "active";

export function statusDot(kind: StatusKind): string {
  switch (kind) {
    case "ok":
      return theme.brandBright("●");
    case "warn":
      return theme.warn("●");
    case "error":
      return theme.error("●");
    case "active":
      return theme.brandBright("●");
    default:
      return theme.dim("·");
  }
}

/** Horizontal rule sized to the terminal (clamped). */
export function rule(char = "─", pad = 2): string {
  const cols = Math.min(72, Math.max(40, (process.stdout.columns || 72) - pad));
  return theme.border(char.repeat(cols));
}
