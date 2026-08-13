import chalk from "chalk";
import * as readline from "readline";

// ─── Spectre color palette ─────────────────────────────────────────────────
// Consistent ANSI colors used across all terminal output.
// Designed to look great on both dark (default) and light terminals.

const C = {
  // Brand
  spectreGreen:  chalk.hex("#1D9E75"),
  spectreDim:    chalk.hex("#5DCAA5"),

  // Severity
  critical:      chalk.hex("#E24B4A"),
  criticalBg:    chalk.bgHex("#3D1414").hex("#F09595"),
  warning:       chalk.hex("#EF9F27"),
  warningBg:     chalk.bgHex("#2E1F06").hex("#FAC775"),
  info:          chalk.hex("#378ADD"),
  pass:          chalk.hex("#639922"),

  // UI chrome
  muted:         chalk.hex("#888780"),
  dim:           chalk.hex("#5F5E5A"),
  border:        chalk.hex("#444441"),
  white:         chalk.hex("#F1EFE8"),
  bold:          chalk.hex("#F1EFE8").bold,

  // Providers
  anthropic:     chalk.hex("#D97757"),
  openai:        chalk.hex("#10A37F"),
  google:        chalk.hex("#4285F4"),
  github:        chalk.hex("#8B949E"),
};

// ─── Box drawing chars ─────────────────────────────────────────────────────

const BOX = {
  tl: "╭", tr: "╮", bl: "╰", br: "╯",
  h: "─", v: "│", x: "┼",
  lt: "├", rt: "┤",
};

// ─── Core renderer ────────────────────────────────────────────────────────

export const ui = {

  // ── Logo / banner ────────────────────────────────────────────────────────

  banner(): void {
    const logo = [
      "                  _            ",
      "   ____ ___  ___ | |_ _____ ___ ",
      "  / __// _ \\/ _ \\| __/ ___// _ \\",
      " _\\__ \\/ ___/ ___/ |_/ /   / ___/",
      "/____/ \\___/\\___/ \\__\\_/    \\___/ ",
    ];

    console.log();
    logo.forEach((line) =>
      console.log("  " + C.spectreGreen(line))
    );
    console.log(
      "  " +
      C.muted("secure vibe coding harness") +
      "  " +
      C.dim("v0.1.0")
    );
    console.log();
  },

  // ── Section header ───────────────────────────────────────────────────────

  section(label: string): void {
    console.log(
      "  " + C.border(BOX.lt + BOX.h + BOX.h) +
      " " + C.muted(label.toUpperCase()) + " " +
      C.border(BOX.h.repeat(Math.max(0, 46 - label.length)) + BOX.rt)
    );
  },

  // ── Spinner (fake — for the renderer demo) ───────────────────────────────

  step(icon: string, label: string, sub?: string, done = true): void {
    const dotIcon = done
      ? C.spectreGreen("●")
      : C.muted("○");
    console.log(
      "  " + dotIcon + "  " +
      (done ? C.white(label) : C.muted(label)) +
      (sub ? "  " + C.dim(sub) : "")
    );
  },

  // ── Finding line ─────────────────────────────────────────────────────────

  finding(severity: "critical" | "warning" | "info", title: string, location: string, fix?: string): void {
    const badge =
      severity === "critical" ? C.criticalBg(" CRIT ") :
      severity === "warning"  ? C.warningBg("  WARN ") :
                                C.info("  INFO ");

    console.log(
      "  " + badge +
      "  " + C.white(title) +
      "  " + C.dim(location)
    );
    if (fix) {
      console.log(
        "  " + " ".repeat(7) + C.spectreDim("→ ") + C.muted(fix)
      );
    }
  },

  // ── Status bar (bottom of session) ───────────────────────────────────────

  statusBar(opts: {
    sandbox: boolean;
    network: boolean;
    exec: boolean;
    findings: number;
    critical: number;
    provider: string;
    model: string;
  }): void {
    const sandboxDot = opts.sandbox ? C.spectreGreen("●") : C.critical("●");
    const netDot     = opts.network ? C.spectreGreen("●") : C.critical("●");
    const execDot    = opts.exec    ? C.spectreGreen("●") : C.critical("●");

    const findingsBadge = opts.critical > 0
      ? C.critical(`${opts.critical} critical`)
      : opts.findings > 0
      ? C.warning(`${opts.findings} warnings`)
      : C.pass("clean");

    const line =
      "  " + sandboxDot + C.muted(" sandbox") +
      "   " + netDot    + C.muted(" network isolated") +
      "   " + execDot   + C.muted(" exec blocked") +
      "   " + C.border("│") +
      "   " + findingsBadge +
      "   " + C.border("│") +
      "   " + C.dim(opts.provider) + C.muted(" · ") + C.dim(opts.model);

    console.log();
    console.log(C.border(BOX.tl + BOX.h.repeat(70) + BOX.tr));
    console.log(line);
    console.log(C.border(BOX.bl + BOX.h.repeat(70) + BOX.br));
  },

  // ── Score card (deploy gate) ──────────────────────────────────────────────

  scoreCard(score: number, allowed: boolean, checks: Array<{
    name: string; status: "pass" | "warn" | "fail"; detail: string
  }>): void {
    const scoreColor =
      score >= 80 ? C.pass :
      score >= 50 ? C.warning :
      C.critical;

    const bar = "█".repeat(Math.round(score / 10)) + C.dim("░".repeat(10 - Math.round(score / 10)));

    console.log();
    console.log("  " + C.bold("Security scorecard"));
    console.log();
    console.log(
      "  " + scoreColor(`${score}`) + C.muted("/100") +
      "   " + bar +
      "   " + (allowed ? C.pass("deploy allowed") : C.critical("deploy blocked"))
    );
    console.log();

    for (const check of checks) {
      const icon =
        check.status === "pass" ? C.pass("✓") :
        check.status === "warn" ? C.warning("⚠") :
        C.critical("✗");
      console.log(
        "  " + icon + "  " +
        (check.status === "pass" ? C.muted(check.name) : C.white(check.name)) +
        C.dim("  " + check.detail)
      );
    }
    console.log();
  },

  // ── Auth provider list ────────────────────────────────────────────────────

  providerList(providers: Array<{
    name: string; connected: boolean; method?: string; model?: string
  }>): void {
    console.log();
    for (const p of providers) {
      const dot  = p.connected ? C.spectreGreen("●") : C.dim("○");
      const name = p.connected ? C.white(p.name.padEnd(18)) : C.muted(p.name.padEnd(18));
      const meta = p.connected && p.method
        ? C.spectreDim(p.method) + (p.model ? C.dim("  " + p.model) : "")
        : C.dim("not connected");
      console.log("  " + dot + "  " + name + "  " + meta);
    }
    console.log();
  },

  // ── Blank + divider ───────────────────────────────────────────────────────

  blank(): void { console.log(); },

  divider(): void {
    console.log("  " + C.border("─".repeat(60)));
  },

  hint(msg: string): void {
    console.log("  " + C.dim(msg));
  },

  error(msg: string): void {
    console.log("  " + C.critical("✗") + "  " + C.critical(msg));
  },

  success(msg: string): void {
    console.log("  " + C.spectreGreen("✓") + "  " + C.white(msg));
  },
};

// ─── Demo: renders all UI states to stdout ────────────────────────────────
// Run:  ts-node src/ui.ts

if (require.main === module) {
  ui.banner();

  ui.section("startup");
  ui.step("●", "Preflight checks passed");
  ui.step("●", "Sandbox spawned", "abc123def456  512mb  1cpu");
  ui.step("●", "Scanner daemon ready");
  ui.step("●", "Git hooks installed");
  ui.step("●", "Host proxy connected", "anthropic · claude-sonnet-4");
  ui.blank();
  ui.hint("Press Ctrl+C to stop.  spectre status  spectre report");

  ui.blank();
  ui.section("findings");
  ui.finding("critical", "SQL injection", "src/db.ts:42",
    "Use parameterized queries: db.query('... WHERE id = $1', [id])");
  ui.finding("critical", "Hardcoded API key", "src/config.ts:8",
    "Move to process.env.API_KEY and add .env to .gitignore");
  ui.finding("warning",  "JWT without expiry", "src/auth.ts:17",
    "Add { expiresIn: '15m' } to jwt.sign() options");
  ui.finding("info",     "console.log in production", "src/server.ts:91");

  ui.blank();
  ui.section("deploy gate");
  ui.scoreCard(55, false, [
    { name: "Dependency CVEs",        status: "fail", detail: "2 critical, 1 high" },
    { name: "Secret scan",            status: "pass", detail: "no secrets detected" },
    { name: "Auth / injection",       status: "fail", detail: "SQL injection on line 42" },
    { name: "HTTP security headers",  status: "warn", detail: "missing CSP, HSTS" },
    { name: "Environment files",      status: "pass", detail: ".env is gitignored" },
    { name: "Package config",         status: "pass", detail: "all versions pinned" },
  ]);

  ui.section("providers");
  ui.providerList([
    { name: "Anthropic",       connected: true,  method: "byok",  model: "claude-sonnet-4" },
    { name: "OpenAI",          connected: false },
    { name: "Google Gemini",   connected: true,  method: "oauth", model: "gemini-2.0-flash" },
    { name: "Mistral",         connected: false },
    { name: "GitHub Copilot",  connected: false },
    { name: "Ollama (local)",  connected: false },
  ]);

  ui.statusBar({
    sandbox:  true,
    network:  true,
    exec:     true,
    findings: 3,
    critical: 2,
    provider: "anthropic",
    model:    "claude-sonnet-4-20250514",
  });
}
