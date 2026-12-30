#!/usr/bin/env node
import { Command } from "commander";
import * as path from "path";
import type { PermissionPreset, Severity } from "@spectre-agent/shared";
import { ensureSemgrep } from "./doctor";

// ─── Lazy command loading (0.3.0) ─────────────────────────────────────────────
// Command modules (chat/agent, scan, init, watch, guard, haunt) load ONLY when
// their command runs. --version / --help / auth must not pay for the agent
// stack or for ora (init-only). Keep this file free of heavy static imports;
// the startup benchmark in CI (scripts/bench-startup.mjs) guards the budget.
const VALID_AGENTS = ["opencode", "claude"] as const;
type AgentName = (typeof VALID_AGENTS)[number];

const VERSION = "0.4.1";

const program = new Command();

// Positional options: once a subcommand token appears, everything after it
// belongs to the subcommand. Without this, options the root also defines
// (--model, --resume <id> for chat) shadow the subcommands' own flags —
// `spectre haunt --resume` errored with "option '--resume <id>' argument
// missing", and `spectre haunt --resume --max-cost-usd 20` silently fed
// "--max-cost-usd" to the root as the resume id and started a FRESH run
// with default caps (RSI round 1, Dec 29). Root options still parse
// normally when they appear before any subcommand (or with none).
program.enablePositionalOptions();

program
  .name("spectre")
  .description(
    "Spectre — open-source coding agent with security built in.\n" +
      "Run `spectre` to chat. Insecure writes are blocked before they land."
  )
  .version(VERSION)
  .argument("[path]", "Project directory to open (default: cwd)")
  .option(
    "--preset <name>",
    "Permission preset: cautious | balanced | autopilot"
  )
  .option("--model <id>", "Model id to use for this session")
  .option("--continue", "Resume the most recent saved session for this project")
  .option("--resume <id>", "Resume a saved session by id (.spectre/sessions/)")
  .action(async (target: string | undefined, opts: { preset?: string; model?: string; continue?: boolean; resume?: string }) => {
    if (!ensureSemgrep()) process.exit(2);
    try {
      const preset = opts.preset as PermissionPreset | undefined;
      if (preset && !["cautious", "balanced", "autopilot"].includes(preset)) {
        console.error(`  Unknown preset '${preset}'. Use cautious | balanced | autopilot`);
        process.exit(2);
      }
      const { runChat } = await import("@spectre-agent/agent");
      const code = await runChat({
        projectDir: target ? path.resolve(target) : process.cwd(),
        preset,
        model: opts.model,
        skipPresetPrompt: Boolean(preset),
        resume: opts.resume,
        continueLast: opts.continue,
      });
      process.exit(code);
    } catch (err: any) {
      console.error("  spectre failed: " + err.message);
      process.exit(2);
    }
  });

// ─── spectre scan ─────────────────────────────────────────────────────────────

program
  .command("scan [path]")
  .description("Scan files for security vulnerabilities and secrets")
  .option("--staged", "Scan git staged files only (pre-commit)", false)
  .option("--files <listfile>", "Scan files listed (newline-delimited, relative to path) — CI mode")
  .option("--format <fmt>", "Output format: text | json", "text")
  .option("--output <file>", "Write results JSON to file (repo-relative path → findings)")
  .option("--fail-on-block", "Exit 1 on findings at/above the block threshold (default behavior)")
  .option("--block-on <severity>", "Block threshold: critical | warning | info")
  .action(async (target = ".", opts: { staged: boolean; files?: string; format?: string; output?: string; blockOn?: Severity }) => {
    if (!ensureSemgrep()) process.exit(2);
    try {
      const { runScan } = await import("./scan");
      const code = await runScan(target, {
        staged: opts.staged,
        files: opts.files,
        format: opts.format === "json" ? "json" : "text",
        output: opts.output,
        blockOn: opts.blockOn,
      });
      process.exit(code);
    } catch (err: any) {
      console.error("  spectre scan failed: " + err.message);
      process.exit(2);
    }
  });

// ─── spectre haunt ────────────────────────────────────────────────────────────

program
  .command("haunt [path]")
  .description("Agentic security audit (HAUNT.md): read-only investigators, capped spend")
  .option("--dry-run", "List candidates and persist run state; make no model calls", false)
  .option("--max-candidates <n>", "Cap the candidate queue (default 200)")
  .option("--max-cost-usd <n>", "Hard spend cap for investigation (default 10)")
  .option("--max-duration <m>", "Hard duration cap in minutes (default 30)")
  .option("--concurrency <n>", "Parallel investigators (default 3)")
  .option("--model <id>", "Model for investigators (default: connected provider's default)")
  .option("--resume", "Continue the latest unfinished run (never re-bills completed candidates)")
  .option("--diff [ref]", "Only audit files changed vs a git ref (default: main)")
  .option("--fix-prompts", "Export fix prompts for the latest run (with --resume: finish it first)")
  .action(async (target = ".", opts: { dryRun: boolean; maxCandidates?: string; maxCostUsd?: string; maxDuration?: string; concurrency?: string; model?: string; resume?: boolean; diff?: string | true; fixPrompts?: boolean }) => {
    if (!ensureSemgrep()) process.exit(2);
    try {
      const { runHauntCommand } = await import("./haunt");
      const code = await runHauntCommand(target, {
        dryRun: opts.dryRun,
        maxCandidates: opts.maxCandidates ? parseInt(opts.maxCandidates, 10) : undefined,
        maxCostUsd: opts.maxCostUsd ? parseFloat(opts.maxCostUsd) : undefined,
        maxDurationMinutes: opts.maxDuration ? parseFloat(opts.maxDuration) : undefined,
        concurrency: opts.concurrency ? parseInt(opts.concurrency, 10) : undefined,
        // The root program also defines --model (chat's); commander lets the
        // parent capture it, so fall back to the program-level value or
        // `spectre haunt --model X` is silently ignored (dogfood, Dec 23).
        model: opts.model ?? program.opts().model,
        resume: opts.resume,
        diff: opts.diff,
        fixPrompts: opts.fixPrompts,
      });
      process.exit(code);
    } catch (err: any) {
      console.error("  spectre haunt failed: " + err.message);
      process.exit(2);
    }
  });

// ─── spectre init ─────────────────────────────────────────────────────────────

program
  .command("init [projectDir]")
  .description("Scaffold .spectrerules, a git pre-commit hook, and the PR bot workflow")
  .action(async (projectDir = ".") => {
    const { runInit } = await import("./init");
    return runInit(path.resolve(projectDir));
  });

// ─── spectre watch ────────────────────────────────────────────────────────────

program
  .command("watch [path]")
  .description("Live session: scan the workspace, then stream findings on every write")
  .action(async (target = ".") => {
    if (!ensureSemgrep()) process.exit(2);
    try {
      const { runWatch } = await import("./watch");
      await runWatch(target);
    } catch (err: any) {
      console.error("  spectre watch failed: " + err.message);
      process.exit(2);
    }
  });

// ─── spectre guard ────────────────────────────────────────────────────────────

program
  .command("guard <agent> [path]")
  .description(`Launch an external AI agent under Spectre supervision (${VALID_AGENTS.join(" | ")})`)
  .option("--dry-run", "Print the integration plan without writing or spawning", false)
  .allowUnknownOption(false)
  .action(async (agent: string, target = ".", opts: { dryRun: boolean }) => {
    if (!VALID_AGENTS.includes(agent as any)) {
      console.error(`  Unknown agent '${agent}'. Valid: ${VALID_AGENTS.join(", ")}`);
      process.exit(2);
    }
    try {
      const { runGuard } = await import("./guard");
      const code = await runGuard(agent as AgentName, target, { dryRun: opts.dryRun });
      process.exit(code);
    } catch (err: any) {
      console.error("  spectre guard failed: " + err.message);
      process.exit(2);
    }
  });

// ─── spectre auth ─────────────────────────────────────────────────────────────

program
  .command("auth")
  .description("Manage provider credentials (also available as /connect in chat)")
  .action(async () => {
    // Reuse chat connect by opening a short-lived flow via runChat is heavy;
    // import providers directly for CLI auth list/status.
    const { listAuth, authPath, firstConnectedProvider } = await import("@spectre-agent/providers");
    const chalk = (await import("chalk")).default;
    const connected = listAuth();
    console.log();
    console.log(chalk.bold("  spectre auth"));
    console.log(chalk.dim(`  store: ${authPath()}`));
    if (connected.length === 0) {
      console.log(chalk.yellow("  No stored credentials. Run `spectre` and /connect."));
    } else {
      for (const c of connected) {
        console.log(
          `  ${c.provider}${c.baseUrl ? chalk.dim(` @ ${c.baseUrl}`) : ""}  ${chalk.dim(c.storedAt)}`
        );
      }
    }
    const first = firstConnectedProvider();
    if (first) console.log(chalk.dim(`\n  default provider: ${first}`));
    console.log();
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err);
  process.exit(2);
});
