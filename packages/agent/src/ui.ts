import * as readline from "readline";
import chalk from "chalk";
import type { PermissionPreset } from "@spectre/shared";
import { PRESET_LABELS } from "./permissions";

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
  for (const line of SPECTRE_LOGO.split("\n")) {
    console.log(chalk.hex("#E8E6E1")(line));
  }
  console.log(chalk.dim("           security-first coding agent"));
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

export async function pickPermissionPreset(rl: readline.Interface): Promise<PermissionPreset> {
  console.log();
  console.log(chalk.bold("  Permission preset"));
  console.log(chalk.dim("  How should Spectre handle tool approvals this session?"));
  console.log();
  console.log(`  ${chalk.cyan("1")}  ${PRESET_LABELS.cautious}`);
  console.log(`  ${chalk.cyan("2")}  ${PRESET_LABELS.balanced}`);
  console.log(`  ${chalk.cyan("3")}  ${PRESET_LABELS.autopilot}`);
  console.log();

  while (true) {
    const ans = (await question(rl, chalk.dim("  Choose 1/2/3 [2]: "))).trim();
    if (!ans || ans === "2") return "balanced";
    if (ans === "1") return "cautious";
    if (ans === "3") return "autopilot";
    if (ans === "cautious" || ans === "balanced" || ans === "autopilot") {
      return ans;
    }
    console.log(chalk.yellow("  Enter 1, 2, or 3."));
  }
}

export async function askPermission(
  rl: readline.Interface,
  tool: string,
  detail: string,
  meta?: { riskLabel?: string; reason?: string }
): Promise<"once" | "always" | "reject"> {
  console.log();
  const label = meta?.riskLabel ? chalk.yellow(` [${meta.riskLabel}]`) : "";
  console.log(chalk.yellow(`  Allow ${tool}?`) + label);
  if (meta?.reason) console.log(chalk.dim(`  ${meta.reason}`));
  console.log(chalk.dim(`  ${detail.slice(0, 200)}${detail.length > 200 ? "…" : ""}`));
  console.log(
    chalk.dim("  [y] once   [a] always this session   [n] reject")
  );
  while (true) {
    const ans = (await question(rl, chalk.dim("  > "))).trim().toLowerCase();
    if (ans === "y" || ans === "yes" || ans === "once") return "once";
    if (ans === "a" || ans === "always") return "always";
    if (ans === "n" || ans === "no" || ans === "reject") return "reject";
  }
}

export function printBanner(opts: {
  projectDir: string;
  model: string;
  provider: string;
  preset: PermissionPreset;
  /** When true, skip the ASCII logo (already printed at session start). */
  skipLogo?: boolean;
  harness?: string;
}): void {
  if (!opts.skipLogo) printLogo();
  console.log(
    chalk.dim(
      `  ${opts.projectDir}  ·  ${opts.provider}/${opts.model}  ·  ${opts.preset}`
    )
  );
  if (opts.harness) console.log(chalk.dim(`  harness  ${opts.harness}`));
  console.log(
    chalk.dim(
      "  /research  /plan  /approve  /implement  /finish  ·  /connect  /models  /cost  /help"
    )
  );
  console.log();
}

export function printHelp(): void {
  console.log(`
  Harness (Research → Plan → Annotate → Implement):
    /research [topic]  Deep-read codebase; write docs/specs/.../research.md
    /plan [notes]      Write/revise plan.md — then annotate in your editor
    /approve           Mark plan approved (does not implement yet)
    /implement | /go   Execute approved plan
    /finish            Verify gate (scan + typecheck) — Done requires PASS
    /harness           Show phase / workflow / policy
    /chat              Freeform mode (skip harness phase gates)

  Audit / scope:
    /workflow [id]     Show or set workflow_id
    /scope <glob…>     Limit implement writes ( /scope clear )
    /allow-main        Permit product writes on main/master
    /runs              List recent .spectre/runs/

  Session:
    /connect           Add a provider API key
    /models            List and switch models
    /cost              Session token usage + estimated cost
    /permissions       Show or change permission preset
    /status            Provider, model, harness
    /help              Show this help
    /exit              Quit

  Efficiency: large tool outputs are CCR-compressed into context; use retrieve
  with the cache_id footer to fetch the full original.

  Tip: during research/plan, product code writes are harness-blocked.
  Path jail + validate_pre + bash risk labels still apply.
`);
}
