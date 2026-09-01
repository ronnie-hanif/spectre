import * as fs from "fs";
import * as path from "path";
import chalk from "chalk";
import ora from "ora";
import { SpectreRulesLoader } from "@spectre-agent/rules";

// ─── spectre init ──────────────────────────────────────────────────────────────
// Zero-Docker setup path. Works with Claude Code, OpenCode, and Conductor.
// Run once per project — commit the output files so the whole team benefits.

export async function runInit(projectDir: string = process.cwd()): Promise<void> {
  console.log();
  console.log(
    "  " + chalk.hex("#1D9E75").bold("spectre init") +
    chalk.hex("#888780")(" — securing this project")
  );
  console.log();

  // Detect what's already in use
  const hasClaude  = fs.existsSync(path.join(projectDir, ".claude"));
  const hasOpenCode = fs.existsSync(path.join(projectDir, "opencode.json")) ||
                      fs.existsSync(path.join(projectDir, ".opencode"));
  const hasGit     = fs.existsSync(path.join(projectDir, ".git"));
  const pkgPath    = path.join(projectDir, "package.json");
  const hasPkg     = fs.existsSync(pkgPath);

  // Detect framework
  let framework: string | undefined;
  if (hasPkg) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps["next"])    framework = "next";
    else if (deps["express"]) framework = "express";
    else if (deps["fastify"]) framework = "fastify";
  }

  const tasks: Array<{ label: string; fn: () => void }> = [];

  // ── .spectrerules ───────────────────────────────────────────────────────────

  const rulesPath = path.join(projectDir, ".spectrerules");
  if (!fs.existsSync(rulesPath)) {
    tasks.push({
      label: ".spectrerules",
      fn: () => {
        const content = SpectreRulesLoader.generateDefault(projectDir, framework);
        fs.writeFileSync(rulesPath, content);
      },
    });
  }

  // ── CLAUDE.md ───────────────────────────────────────────────────────────────

  const claudeMdPath = path.join(projectDir, "CLAUDE.md");
  if (!fs.existsSync(claudeMdPath)) {
    tasks.push({
      label: "CLAUDE.md",
      fn: () => {
        fs.writeFileSync(claudeMdPath, generateClaudeMd(projectDir, framework));
      },
    });
  }

  // ── .claude/settings.json ───────────────────────────────────────────────────

  if (!fs.existsSync(path.join(projectDir, ".claude", "settings.json"))) {
    tasks.push({
      label: ".claude/settings.json",
      fn: () => {
        fs.mkdirSync(path.join(projectDir, ".claude"), { recursive: true });
        fs.writeFileSync(
          path.join(projectDir, ".claude", "settings.json"),
          JSON.stringify(generateClaudeSettings(), null, 2)
        );
      },
    });
  }

  // ── opencode.json patch ─────────────────────────────────────────────────────

  if (hasOpenCode) {
    tasks.push({
      label: "opencode.json (Spectre plugin)",
      fn: () => patchOpenCodeConfig(projectDir),
    });
  }

  // ── .github/workflows/spectre-review.yml ───────────────────────────────────

  if (hasGit) {
    const workflowPath = path.join(
      projectDir, ".github", "workflows", "spectre-review.yml"
    );
    if (!fs.existsSync(workflowPath)) {
      tasks.push({
        label: ".github/workflows/spectre-review.yml",
        fn: () => {
          fs.mkdirSync(path.dirname(workflowPath), { recursive: true });
          const prBotSrc = path.join(__dirname, "../../pr-bot/spectre-review.yml");
          if (fs.existsSync(prBotSrc)) {
            fs.copyFileSync(prBotSrc, workflowPath);
          }
        },
      });
    }
  }

  // ── .github/dependabot.yml ──────────────────────────────────────────────────

  if (hasGit) {
    const dependabotPath = path.join(projectDir, ".github", "dependabot.yml");
    if (!fs.existsSync(dependabotPath)) {
      tasks.push({
        label: ".github/dependabot.yml",
        fn: () => {
          fs.mkdirSync(path.dirname(dependabotPath), { recursive: true });
          fs.writeFileSync(dependabotPath, generateDependabot(hasPkg));
        },
      });
    }
  }

  // ── git pre-commit hook ─────────────────────────────────────────────────────

  if (hasGit) {
    const hookPath = path.join(projectDir, ".git", "hooks", "pre-commit");
    if (!fs.existsSync(hookPath)) {
      tasks.push({
        label: "git pre-commit hook (secret scan)",
        fn: () => {
          fs.mkdirSync(path.dirname(hookPath), { recursive: true });
          fs.writeFileSync(
            hookPath,
            `#!/bin/sh\n# Installed by Spectre\nnpx spectre scan --staged --fail-on-block\n`,
            { mode: 0o755 }
          );
        },
      });
    }
  }

  // ── Run all tasks ────────────────────────────────────────────────────────────

  for (const task of tasks) {
    const spinner = ora(task.label).start();
    try {
      task.fn();
      spinner.succeed(task.label);
    } catch (err: any) {
      spinner.fail(`${task.label} — ${err.message}`);
    }
  }

  if (tasks.length === 0) {
    console.log(chalk.hex("#888780")("  Everything already configured."));
  }

  // ── Summary ──────────────────────────────────────────────────────────────────

  console.log();
  console.log(
    "  " + chalk.hex("#1D9E75")("✓") +
    chalk.hex("#888780")(" Spectre configured. Commit these files to share with your team:")
  );
  console.log();

  const toCommit = [
    ".spectrerules",
    "CLAUDE.md",
    ".claude/settings.json",
    hasOpenCode ? "opencode.json" : null,
    ".github/workflows/spectre-review.yml",
    ".github/dependabot.yml",
  ].filter(Boolean);

  for (const f of toCommit) {
    console.log("    " + chalk.hex("#5F5E5A")(f as string));
  }

  console.log();
  console.log(
    chalk.hex("#888780")("  No Docker required. Spectre now runs alongside your AI agent.")
  );
  console.log();
}

// ─── File generators ──────────────────────────────────────────────────────────

function generateClaudeMd(projectDir: string, framework?: string): string {
  const name = path.basename(projectDir);
  return `# Security rules for ${name}

Spectre is active on this project. Follow these rules on every file you write.

## Security requirements

1. **No hardcoded secrets** — use \`process.env.KEY_NAME\`, never inline values
2. **Parameterized queries only** — never interpolate user input into SQL
3. **Scope all DB queries to the current user** — add \`WHERE user_id = $userId\` or use RLS
4. **Hash passwords with bcrypt** — never MD5, SHA1, or plain storage
5. **JWT must have expiry** — always add \`{ expiresIn: '15m' }\` to \`jwt.sign()\`
6. **Rate limit auth endpoints** — every \`/login\`, \`/register\`, \`/reset-password\` route needs a limiter
7. **Add CAPTCHA to auth forms** — use Cloudflare Turnstile on login/register forms
8. **No \`eval()\` with user input** — no exceptions
${framework === "next" ? "9. **Next.js headers** — configure CSP and HSTS in next.config.js\n" : ""}
## Before suggesting a deploy

Call the \`spectre_deploy_gate\` MCP tool. If the score is below 80 or any check fails, fix the issues first.

## Project security policy

See \`.spectrerules\` for this project's specific rules (banned packages, required packages, suppressed rules).
`;
}

function generateClaudeSettings(): object {
  return {
    permissions: {
      deny: [
        // Block the most dangerous shell patterns outright
        "Bash(rm -rf *)",
        "Bash(rm -rf /*)",
        "Bash(curl * | sh)",
        "Bash(curl * | bash)",
        "Bash(wget * | sh)",
        "Bash(wget * | bash)",
        "Bash(chmod 777 *)",
        "Bash(sudo *)",
        // Block writing outside the project
        "Write(~/*)",
        "Write(/etc/*)",
        "Write(/usr/*)",
      ],
    },
    mcpServers: {
      spectre: {
        command: "npx",
        args: ["@spectre-agent/mcp"],
      },
    },
  };
}

function patchOpenCodeConfig(projectDir: string): void {
  const configPath =
    fs.existsSync(path.join(projectDir, "opencode.json"))
      ? path.join(projectDir, "opencode.json")
      : path.join(projectDir, ".opencode", "opencode.json");

  let config: any = {};
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, "utf-8");
    try {
      config = JSON.parse(raw);
    } catch {
      // Never clobber an unparseable (possibly JSONC) config — bail out loudly.
      throw new Error(`Could not parse ${configPath} — refusing to modify it. Merge the Spectre plugin into it manually.`);
    }
  }

  // Add Spectre plugin
  config.plugin = [
    ...(config.plugin ?? []).filter((p: string) => p !== "@spectre-agent/opencode-plugin"),
    "@spectre-agent/opencode-plugin",
  ];

  // Add Spectre MCP server
  config.mcp = {
    ...(config.mcp ?? {}),
    spectre: {
      type: "local",
      command: ["npx", "@spectre-agent/mcp"],
    },
  };

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
}

function generateDependabot(hasNpm: boolean): string {
  const updates: string[] = [];

  if (hasNpm) {
    updates.push(`  - package-ecosystem: "npm"
    directory: "/"
    schedule:
      interval: "weekly"
    open-pull-requests-limit: 10
    labels:
      - "dependencies"
      - "security"
    ignore:
      # Major version bumps — review manually
      - dependency-name: "*"
        update-types: ["version-update:semver-major"]`);
  }

  updates.push(`  - package-ecosystem: "github-actions"
    directory: "/"
    schedule:
      interval: "weekly"`);

  return `# Dependabot configuration — scaffolded by Spectre
# Keeps dependencies updated automatically, catching CVEs before you ship.
# https://docs.github.com/en/code-security/dependabot

version: 2
updates:
${updates.join("\n\n")}
`;
}
