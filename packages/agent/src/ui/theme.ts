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
  text: (s: string) => chalk.reset(s),
  success: (s: string) => chalk.hex("#1D9E75")(s),
  warn: (s: string) => chalk.hex("#D97706")(s),
  error: (s: string) => chalk.hex("#E24B4A")(s),
  info: (s: string) => chalk.hex("#0369A1")(s),
  you: (s: string) => chalk.hex("#5DCAA5").bold(s),
  tool: (s: string) => chalk.hex("#888780")(s),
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

export function indent(s: string, n = 2): string {
  const pad = " ".repeat(n);
  return s
    .split("\n")
    .map((line) => (line.length ? pad + line : line))
    .join("\n");
}
