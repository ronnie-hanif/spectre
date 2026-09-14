import chalk from "chalk";
import type { Severity } from "@spectre-agent/shared";

export const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

export const SEVERITY_COLOR: Record<Severity, (s: string) => string> = {
  critical: chalk.red,
  warning: chalk.yellow,
  info: chalk.dim,
};

export function severityGte(a: Severity, b: Severity): boolean {
  return SEVERITY_ORDER[a] <= SEVERITY_ORDER[b];
}
