import chalk from "chalk";

/**
 * Spectre terminal palette — mid-luminance accents so logo/prompts
 * stay readable on both light and dark terminal backgrounds.
 * Inspired by CLI status-dot / prompt hierarchy patterns.
 */
export const theme = {
  brand: (s: string) => chalk.hex("#0F766E")(s),
  brandBright: (s: string) => chalk.hex("#0D9488")(s),
  accent: (s: string) => chalk.hex("#0F766E").bold(s),
  muted: (s: string) => chalk.dim(s),
  text: (s: string) => chalk.reset(s),
  success: (s: string) => chalk.hex("#059669")(s),
  warn: (s: string) => chalk.hex("#D97706")(s),
  error: (s: string) => chalk.hex("#DC2626")(s),
  info: (s: string) => chalk.hex("#0369A1")(s),
  you: (s: string) => chalk.hex("#0E7490").bold(s),
  tool: (s: string) => chalk.hex("#64748B")(s),
  border: (s: string) => chalk.hex("#78716C")(s),
};

export type StatusKind = "ok" | "warn" | "error" | "idle" | "active";

export function statusDot(kind: StatusKind): string {
  switch (kind) {
    case "ok":
      return theme.success("●");
    case "warn":
      return theme.warn("●");
    case "error":
      return theme.error("●");
    case "active":
      return theme.brandBright("●");
    default:
      return theme.muted("·");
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
