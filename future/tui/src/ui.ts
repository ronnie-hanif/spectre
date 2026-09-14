import chalk from "chalk";

// ─── Spectre color palette ─────────────────────────────────────────────────
// Only what the live callers (host-proxy gateway setup) use.

const C = {
  spectreGreen: chalk.hex("#1D9E75"),
  critical:     chalk.hex("#E24B4A"),
  white:        chalk.hex("#F1EFE8"),
};

export const ui = {
  error(msg: string): void {
    console.log("  " + C.critical("✗") + "  " + C.critical(msg));
  },

  success(msg: string): void {
    console.log("  " + C.spectreGreen("✓") + "  " + C.white(msg));
  },
};
