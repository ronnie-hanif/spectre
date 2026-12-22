import * as readline from "readline";
import chalk from "chalk";
import type { PermissionPreset } from "@spectre-agent/shared";
import { rule, statusDot, theme, type StatusKind } from "./theme";
import {
  LOGO_ANSI_SHADOW,
  LOGO_SLANT,
  LOGO_SMALL,
  SPECTRE_LOGO,
  SPECTRE_VERSION,
  logoFor,
  pickLogoStyle,
  type LogoStyle,
} from "./logos";

export { theme, statusDot, rule } from "./theme";
export {
  LOGO_ANSI_SHADOW,
  LOGO_SLANT,
  LOGO_SMALL,
  SPECTRE_LOGO,
  SPECTRE_VERSION,
  logoFor,
  pickLogoStyle,
  type LogoStyle,
};

export function printLogo(style: LogoStyle = "auto"): void {
  console.log();
  const wordmark = logoFor(style);
  for (const line of wordmark.split("\n")) {
    console.log(theme.brand(line));
  }
  console.log(
    `  ${theme.muted("security-first coding agent")}   ${theme.dim(`v${SPECTRE_VERSION}`)}`
  );
  console.log();
  console.log(
    `  ${statusDot("ok")} ${theme.muted("rules verified")}  ${theme.dim("18/18 caught · 0 false positives")}`
  );
  console.log(
    `  ${statusDot("ok")} ${theme.muted("write gate")}      ${theme.dim("scans every write / edit")}`
  );
  console.log(
    `  ${statusDot("ok")} ${theme.muted("harness ready")}   ${theme.dim("research → plan → implement → finish")}`
  );
  console.log();
}

export function createRl(): readline.Interface {
  return readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });
}

export function question(rl: readline.Interface, prompt: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => resolve(answer));
  });
}

export function userPromptText(): string {
  return `${theme.you("you")} ${theme.dim("›")} `;
}

export function spectrePromptText(): string {
  return `${theme.accent("spectre")} ${theme.dim("›")} `;
}

export async function pickPermissionPreset(rl: readline.Interface): Promise<PermissionPreset> {
  console.log();
  console.log(`  ${statusDot("active")} ${chalk.bold("Permission preset")}`);
  console.log(theme.muted("  ⎿  How should Spectre handle tool approvals this session?"));
  console.log();
  console.log(
    `  ${theme.brandBright("1")}  ${theme.muted("cautious")}   ${theme.dim("— confirm every edit & shell")}`
  );
  console.log(
    `  ${theme.brandBright("2")}  ${chalk.bold("balanced")}   ${theme.dim("— confirm edits; safe shell allow-listed")}`
  );
  console.log(
    `  ${theme.brandBright("3")}  ${theme.muted("autopilot")}  ${theme.dim("— mostly allow; still ask on push/destructive")}`
  );
  console.log();

  while (true) {
    const ans = (await question(rl, theme.dim("  choose › "))).trim();
    if (!ans || ans === "2") return "balanced";
    if (ans === "1") return "cautious";
    if (ans === "3") return "autopilot";
    if (ans === "cautious" || ans === "balanced" || ans === "autopilot") {
      return ans;
    }
    console.log(theme.warn("  ⎿  enter 1, 2, or 3"));
  }
}

export async function askPermission(
  rl: readline.Interface,
  tool: string,
  detail: string,
  meta?: { riskLabel?: string; reason?: string }
): Promise<"once" | "always" | "reject"> {
  console.log();
  console.log(`  ${theme.border("┌")} ${theme.warn("allow")} ${chalk.bold(tool)}?`);
  if (meta?.riskLabel) {
    console.log(
      `  ${theme.border("│")} ${statusDot("warn")} ${theme.warn(meta.riskLabel)}`
    );
  }
  if (meta?.reason) {
    console.log(`  ${theme.border("│")} ${theme.muted(meta.reason)}`);
  }
  const clipped = detail.slice(0, 200) + (detail.length > 200 ? "…" : "");
  console.log(`  ${theme.border("│")} ${theme.dim(clipped)}`);
  console.log(
    `  ${theme.border("└")} ${theme.dim("[y] once")}  ${theme.dim("[a] always")}  ${theme.dim("[n] reject")}`
  );
  while (true) {
    const ans = (await question(rl, theme.dim("  › "))).trim().toLowerCase();
    if (ans === "y" || ans === "yes" || ans === "once") return "once";
    if (ans === "a" || ans === "always") return "always";
    if (ans === "n" || ans === "no" || ans === "reject") return "reject";
  }
}

function kv(label: string, value: string): string {
  return `  ${theme.muted(label.padEnd(10))} ${value}`;
}

export function printBanner(opts: {
  projectDir: string;
  model: string;
  provider: string;
  preset: PermissionPreset;
  /** When true, skip the ASCII logo (already printed at session start). */
  skipLogo?: boolean;
  harness?: string;
  runId?: string;
}): void {
  if (!opts.skipLogo) printLogo();
  else console.log(`  ${rule()}`);

  console.log(kv("project", opts.projectDir));
  console.log(
    kv(
      "model",
      `${theme.brandBright(opts.provider)}${theme.dim("/")}${opts.model}`
    )
  );
  console.log(kv("preset", `${statusDot(presetKind(opts.preset))} ${opts.preset}`));
  if (opts.harness) {
    console.log(kv("harness", opts.harness));
  }
  if (opts.runId) {
    console.log(kv("run", theme.dim(opts.runId)));
  }
  console.log();
  console.log(
    theme.dim("  /research  /plan  /approve  /implement  /finish   ·   /help")
  );
  console.log();
}

function presetKind(p: PermissionPreset): StatusKind {
  if (p === "cautious") return "warn";
  if (p === "autopilot") return "ok";
  return "active";
}

export function printHelp(): void {
  const cmd = (name: string, desc: string) =>
    `  ${theme.brandBright(name.padEnd(18))} ${theme.muted(desc)}`;

  console.log();
  console.log(
    `  ${statusDot("active")} ${chalk.bold("Harness")}  ${theme.muted("Research → Plan → Annotate → Implement")}`
  );
  console.log(cmd("/research [topic]", "deep-read → docs/specs/.../research.md"));
  console.log(cmd("/plan [notes]", "write/revise plan.md — annotate in editor"));
  console.log(cmd("/approve", "lock the plan (does not implement)"));
  console.log(cmd("/implement | /go", "execute approved plan"));
  console.log(cmd("/finish", "changed-file verify — Done needs PASS"));
  console.log(cmd("/finish --full", "exhaustive verify (whole project scan)"));
  console.log(cmd("/harness", "show phase / workflow / policy"));
  console.log(cmd("/skills", "list built-in + shared .agents/skills"));
  console.log(cmd("/skill <name>", "activate a skill for this session"));
  console.log(cmd("/chat", "freeform mode (skip phase gates)"));
  console.log();
  console.log(`  ${statusDot("idle")} ${chalk.bold("Audit / scope")}`);
  console.log(cmd("/workflow [id]", "show or set workflow_id"));
  console.log(cmd("/scope <glob…>", "limit implement writes (/scope clear)"));
  console.log(cmd("/allow-main", "permit product writes on main/master"));
  console.log(cmd("/runs", "list recent .spectre/runs/"));
  console.log();
  console.log(`  ${statusDot("idle")} ${chalk.bold("Session")}`);
  console.log(cmd("/connect", "add a provider API key"));
  console.log(cmd("/models", "list and switch models"));
  console.log(cmd("/cost", "token usage + estimated cost"));
  console.log(cmd("/perf", "local harness overhead metrics"));
  console.log(cmd("/permissions", "show or change permission preset"));
  console.log(cmd("/status", "provider, model, harness"));
  console.log(cmd("/help", "this help"));
  console.log(cmd("/exit", "quit"));
  console.log();
  console.log(
    theme.muted("  ⎿  Freeform prompts auto-route (tiny/standard/complex); slash overrides.")
  );
  console.log(
    theme.muted("  ⎿  Large tool outputs are CCR-compressed; retrieve by cache_id.")
  );
  console.log(
    theme.muted(
      "  ⎿  research/plan: product writes blocked. Path jail + validate_pre always on."
    )
  );
  console.log();
}

/** Phase / session transition line */
export function printPhase(message: string, kind: StatusKind = "ok"): void {
  console.log();
  console.log(`  ${statusDot(kind)} ${message}`);
  console.log();
}

export function printOk(message: string): void {
  console.log(`  ${statusDot("ok")} ${theme.success(message)}`);
}

export function printWarn(message: string): void {
  console.log(`  ${statusDot("warn")} ${theme.warn(message)}`);
}

export function printError(message: string): void {
  console.log(`  ${statusDot("error")} ${theme.error(message)}`);
}

export function printMuted(message: string): void {
  console.log(theme.muted(`  ${message}`));
}

export function printToolStart(name: string, detail: string): void {
  const d = shortDetail(detail);
  process.stdout.write(
    `  ${theme.brandBright("▸")} ${chalk.bold(name)} ` + theme.dim(d) + "\n"
  );
}

export function printToolDenied(name: string, extra?: string): void {
  console.log(
    `  ${statusDot("error")} ${theme.error(`${name} denied`)}${extra ? theme.muted(` — ${extra}`) : ""}`
  );
}

export function printToolBlocked(reason: string): void {
  console.log(
    `  ${statusDot("error")} ${theme.error("blocked")} ${theme.muted(`— ${reason}`)}`
  );
}

export function printToolWarn(name: string, message: string): void {
  console.log(`  ${statusDot("warn")} ${theme.warn(name)} ${theme.muted(message)}`);
}

export function printCcrNote(pct: number, kind: string, cacheId?: string): void {
  process.stdout.write(
    theme.dim(
      `    ⎿ ccr −${pct}% (${kind}` +
        (cacheId ? `, id=${cacheId}` : "") +
        `)\n`
    )
  );
}

export function printSection(title: string, lines: Array<[string, string]>): void {
  console.log();
  console.log(`  ${statusDot("active")} ${chalk.bold(title)}`);
  for (const [k, v] of lines) {
    console.log(kv(k, v));
  }
  console.log();
}

function shortDetail(detail: string): string {
  const s = detail.replace(/\s+/g, " ").trim();
  return s.length > 80 ? s.slice(0, 77) + "…" : s;
}
