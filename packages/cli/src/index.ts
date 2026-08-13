#!/usr/bin/env node
import { Command } from "commander";
import * as path from "path";
import type { Severity } from "@spectre/shared";
import { runScan } from "./scan";
import { runInit } from "./init";
import { runWatch } from "./watch";
import { runGuard, VALID_AGENTS, type AgentName } from "./guard";

const VERSION = "0.1.0";

const program = new Command();

program
  .name("spectre")
  .description(
    "Spectre — the security layer for AI-written code.\n" +
    "Scans every change for vulnerabilities and blocks insecure code before it ships."
  )
  .version(VERSION);

// ─── spectre scan ─────────────────────────────────────────────────────────────

program
  .command("scan [path]")
  .description("Scan files for security vulnerabilities and secrets")
  .option("--staged", "Scan git staged files only (pre-commit)", false)
  .option("--fail-on-block", "Exit 1 on findings at/above the block threshold (default behavior)")
  .option("--block-on <severity>", "Block threshold: critical | warning | info")
  .action(async (target = ".", opts: { staged: boolean; blockOn?: Severity }) => {
    try {
      const code = await runScan(target, { staged: opts.staged, blockOn: opts.blockOn });
      process.exit(code);
    } catch (err: any) {
      console.error("  spectre scan failed: " + err.message);
      process.exit(2);
    }
  });

// ─── spectre init ─────────────────────────────────────────────────────────────

program
  .command("init [projectDir]")
  .description("Scaffold .spectrerules, a git pre-commit hook, and the PR bot workflow")
  .action(async (projectDir = ".") => runInit(path.resolve(projectDir)));

// ─── spectre watch ────────────────────────────────────────────────────────────

program
  .command("watch [path]")
  .description("Live session: scan the workspace, then stream findings on every write")
  .action(async (target = ".") => {
    try {
      await runWatch(target);
    } catch (err: any) {
      console.error("  spectre watch failed: " + err.message);
      process.exit(2);
    }
  });

// ─── spectre guard ────────────────────────────────────────────────────────────

program
  .command("guard <agent> [path]")
  .description(`Launch an AI agent under Spectre supervision (${VALID_AGENTS.join(" | ")})`)
  .option("--dry-run", "Print the integration plan without writing or spawning", false)
  .allowUnknownOption(false)
  .action(async (agent: string, target = ".", opts: { dryRun: boolean }) => {
    if (!VALID_AGENTS.includes(agent as any)) {
      console.error(`  Unknown agent '${agent}'. Valid: ${VALID_AGENTS.join(", ")}`);
      process.exit(2);
    }
    try {
      const code = await runGuard(agent as AgentName, target, { dryRun: opts.dryRun });
      process.exit(code);
    } catch (err: any) {
      console.error("  spectre guard failed: " + err.message);
      process.exit(2);
    }
  });

program.parse(process.argv);
if (!process.argv.slice(2).length) program.outputHelp();
