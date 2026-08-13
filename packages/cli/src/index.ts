#!/usr/bin/env node
import { Command } from "commander";
import * as path from "path";
import type { Severity } from "@spectre/shared";
import { runScan } from "./scan";
import { runInit } from "./init";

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

program.parse(process.argv);
if (!process.argv.slice(2).length) program.outputHelp();
