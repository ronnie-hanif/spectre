import * as readline from "readline";
import chalk from "chalk";
import type { PermissionPreset } from "@spectre/shared";
import { rule, statusDot, theme, type StatusKind } from "./theme";

export { theme, statusDot, rule } from "./theme";

export const SPECTRE_LOGO = [
  "  .-')     _ (`-.    ('-.             .-') _   _  .-')     ('-.",
  " ( OO ).  ( (OO  ) _(  OO)           (  OO) ) ( \\( -O )  _(  OO)",
  "(_)---\\_)_.`     \\(,------.   .-----./     '._ ,------. (,------.",
  "/    _ |(__...--'' |  .---'  '  .--./|'--...__)|   /`. ' |  .---'",
  "\\  :` `. |  /  | | |  |      |  |('-.'--.  .--'|  /  | | |  |",
  " '..`''.)|  |_.' |(|  '--.  /_) |OO  )  |  |   |  |_.' |(|  '--.",
  ".-._)   \\|  .___.' |  .--'  ||  |`-'|   |  |   |  .  '.' |  .--'",
  "\\       /|  |      |  `---.(_'  '--'\\   |  |   |  |\\  \\  |  `---.",
  " `-----' `--'      `------'   `-----'   `--'   `--' '--' `------'",
].join("\n");

export function printLogo(): void {
  console.log();
  const lines = SPECTRE_LOGO.split("\n");
  lines.forEach((line, i) => {
    // Slight depth: top lines brighter brand, lower lines muted
    const paint = i < 4 ? theme.brandBright : theme.brand;
    console.log(paint(line));
  });
  console.log();
  console.log(
    `  ${statusDot("active")} ${theme.muted("security-first coding agent")}`
  );
  console.log(`  ${rule()}`);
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
  return `${theme.you("you")} ${theme.muted("›")} `;
}

export function spectrePromptText(): string {
  return `${theme.accent("spectre")} ${theme.muted("›")} `;
}

export async function pickPermissionPreset(rl: readline.Interface): Promise<PermissionPreset> {
  console.log();
  console.log(`  ${statusDot("active")} ${chalk.bold("Permission preset")}`);
  console.log(theme.muted("  ⎿  How should Spectre handle tool approvals this session?"));
  console.log();
  console.log(
    `  ${theme.brandBright("1")}  ${theme.muted("cautious")}   ${theme.muted("— confirm every edit & shell")}`
  );
  console.log(
    `  ${theme.brandBright("2")}  ${chalk.bold("balanced")}   ${theme.muted("— confirm edits; safe shell allow-listed")}`
  );
  console.log(
    `  ${theme.brandBright("3")}  ${theme.muted("autopilot")}  ${theme.muted("— mostly allow; still ask on push/destructive")}`
  );
  console.log();

  while (true) {
    const ans = (await question(rl, theme.muted("  choose › "))).trim();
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
  console.log(`  ${theme.border("│")} ${theme.muted(clipped)}`);
  console.log(
    `  ${theme.border("└")} ${theme.muted("[y] once")}  ${theme.muted("[a] always")}  ${theme.muted("[n] reject")}`
  );
  while (true) {
    const ans = (await question(rl, theme.muted("  › "))).trim().toLowerCase();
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
      `${theme.brandBright(opts.provider)}${theme.muted("/")}${opts.model}`
    )
  );
  console.log(kv("preset", `${statusDot(presetKind(opts.preset))} ${opts.preset}`));
  if (opts.harness) {
    console.log(kv("harness", opts.harness));
  }
  if (opts.runId) {
    console.log(kv("run", theme.muted(opts.runId)));
  }
  console.log();
  console.log(
    theme.muted(
      "  /research  /plan  /approve  /implement  /finish   ·   /help"
    )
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
  console.log(`  ${statusDot("active")} ${chalk.bold("Harness")}  ${theme.muted("Research → Plan → Annotate → Implement")}`);
  console.log(cmd("/research [topic]", "deep-read → docs/specs/.../research.md"));
  console.log(cmd("/plan [notes]", "write/revise plan.md — annotate in editor"));
  console.log(cmd("/approve", "lock the plan (does not implement)"));
  console.log(cmd("/implement | /go", "execute approved plan"));
  console.log(cmd("/finish", "verify gate (scan + typecheck) — Done needs PASS"));
  console.log(cmd("/harness", "show phase / workflow / policy"));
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
  console.log(cmd("/permissions", "show or change permission preset"));
  console.log(cmd("/status", "provider, model, harness"));
  console.log(cmd("/help", "this help"));
  console.log(cmd("/exit", "quit"));
  console.log();
  console.log(
    theme.muted("  ⎿  Large tool outputs are CCR-compressed; retrieve by cache_id.")
  );
  console.log(
    theme.muted("  ⎿  research/plan: product writes blocked. Path jail + validate_pre always on.")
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
    theme.tool(`  ${theme.brandBright("▸")} ${chalk.bold(name)} `) + theme.muted(d) + "\n"
  );
}

export function printToolDenied(name: string, extra?: string): void {
  console.log(
    `  ${statusDot("error")} ${theme.error(`${name} denied`)}${extra ? theme.muted(` — ${extra}`) : ""}`
  );
}

export function printToolBlocked(reason: string): void {
  console.log(`  ${statusDot("error")} ${theme.error("blocked")} ${theme.muted(`— ${reason}`)}`);
}

export function printToolWarn(name: string, message: string): void {
  console.log(`  ${statusDot("warn")} ${theme.warn(name)} ${theme.muted(message)}`);
}

export function printCcrNote(pct: number, kind: string, cacheId?: string): void {
  process.stdout.write(
    theme.muted(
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
