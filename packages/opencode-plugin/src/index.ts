import type { Plugin } from "@opencode-ai/plugin";
import { ScannerDaemon } from "@spectre/scanner";
import { SpectreRulesLoader } from "@spectre/rules";
import * as path from "path";
import * as fs from "fs";

// ─── Spectre OpenCode plugin ──────────────────────────────────────────────────
// Drop this in .opencode/plugins/spectre.ts or install via:
// npm install @spectre/opencode-plugin
//
// Then in opencode.json:
// { "plugin": ["@spectre/opencode-plugin"] }

const SECURITY_SYSTEM_PROMPT = `
SECURITY RULES — follow these on every file you write, no exceptions:
1. Never hardcode API keys, tokens, passwords, or secrets — use process.env
2. Always use parameterized queries — never interpolate user input into SQL
3. Hash passwords with bcrypt or argon2 — never MD5, SHA1, or plain storage
4. Always add { expiresIn } to jwt.sign() calls
5. Scope all DB queries to the current user — add WHERE user_id = $userId
6. Add rate limiting to every auth endpoint (/login, /register, /reset)
7. Never use eval() or new Function() with user-controlled input
8. Add .env and .env.* to .gitignore before creating any env files
`.trim();

export const SpectrePlugin: Plugin = async (ctx) => {
  const projectDir = ctx.app.projectDir ?? process.cwd();
  const rulesLoader = new SpectreRulesLoader(projectDir);
  const rules = rulesLoader.load();

  // Scanner — same engine as the CLI, running inside OpenCode's process
  const scanner = new ScannerDaemon(
    projectDir,
    path.join(__dirname, "../scanner/rules"),
    path.join(projectDir, ".spectre-scan-results.json")
  );

  scanner.start();

  ctx.app.log("info", "[Spectre] Security scanner active");

  return {
    // ── 1. Inject security context into every LLM call ────────────────────
    // This runs before the prompt reaches the model — agent always has
    // security rules in its context, not just when you remember to ask.
    "chat.params": async (input) => {
      const systemAddition = [
        SECURITY_SYSTEM_PROMPT,
        "",
        // Inject .spectrerules context
        rules.blockOn !== "critical"
          ? `Note: This project blocks on ${rules.blockOn} severity and above.`
          : "",
        rules.requiredPackages?.length
          ? `Required packages for this project: ${rules.requiredPackages.join(", ")}`
          : "",
        rules.bannedPackages?.length
          ? `Banned packages — do not use: ${rules.bannedPackages.join(", ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");

      return {
        ...input,
        system: input.system
          ? `${input.system}\n\n${systemAddition}`
          : systemAddition,
      };
    },

    // ── 2. Intercept writes — scan before the file hits disk ──────────────
    // This is the core security gate. If the agent tries to write a file
    // with critical findings, we throw — OpenCode sees a tool failure and
    // tells the user why without the bad code ever landing.
    "tool.execute.before": async (input) => {
      const tool = input.tool;

      // Only intercept file write tools
      if (!["write", "edit", "apply_patch"].includes(tool)) return;

      // Get the content being written
      const content =
        input.args?.content ??
        input.args?.new_str ??
        input.args?.patchText ??
        "";

      const filePath =
        input.args?.path ??
        input.args?.file_path ??
        "";

      if (!content || !filePath) return;

      // Write to temp file, scan it
      const tmpPath = `${filePath}.spectre-tmp`;
      fs.writeFileSync(tmpPath, content, "utf-8");

      let scanResult;
      try {
        scanResult = await scanner.scanFile(tmpPath);
      } finally {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      }

      const { active, blocked } = rulesLoader.applyToFindings(
        scanResult.findings
      );

      if (blocked) {
        const criticalFindings = active.filter(
          (f) => f.severity === "critical"
        );

        // Throw to block the tool call — OpenCode surfaces this as an error
        const summary = criticalFindings
          .slice(0, 3)
          .map((f) => `• ${f.title}: ${f.fix}`)
          .join("\n");

        throw new Error(
          `[Spectre] Write blocked — ${criticalFindings.length} critical finding${criticalFindings.length > 1 ? "s" : ""} in ${path.basename(filePath)}:\n${summary}\n\nFix these issues before writing the file.`
        );
      }

      // Warn-level findings — log but don't block
      const warnings = active.filter((f) => f.severity === "warning");
      if (warnings.length > 0) {
        ctx.app.log(
          "warn",
          `[Spectre] ${warnings.length} warning${warnings.length > 1 ? "s" : ""} in ${path.basename(filePath)}: ${warnings.map((f) => f.title).join(", ")}`
        );
      }
    },

    // ── 3. Post-write: log findings to session ────────────────────────────
    "tool.execute.after": async (input) => {
      const tool = input.tool;
      if (!["write", "edit", "apply_patch"].includes(tool)) return;

      const filePath =
        input.args?.path ?? input.args?.file_path ?? "";
      if (!filePath || !fs.existsSync(filePath)) return;

      const scanResult = await scanner.scanFile(filePath);
      const { active } = rulesLoader.applyToFindings(scanResult.findings);

      if (active.length > 0) {
        ctx.app.log(
          "info",
          `[Spectre] ${path.basename(filePath)}: ${active.length} finding${active.length > 1 ? "s" : ""} — run 'spectre report' for details`
        );
      }
    },

    // ── 4. Session compaction — inject security memory ────────────────────
    // When OpenCode compacts a long session, Spectre injects the project's
    // current security posture so the agent never loses track of known issues.
    "session.compacting": async (input) => {
      const resultsPath = path.join(
        projectDir,
        ".spectre-scan-results.json"
      );
      if (!fs.existsSync(resultsPath)) return input;

      const results = JSON.parse(fs.readFileSync(resultsPath, "utf-8"));
      const allFindings = Object.values(results).flatMap(
        (r: any) => r.findings ?? []
      );
      const critical = allFindings.filter(
        (f: any) => f.severity === "critical"
      );
      const warnings = allFindings.filter(
        (f: any) => f.severity === "warning"
      );

      if (allFindings.length === 0) return input;

      const securityContext = [
        "## Spectre security context (carry forward)",
        critical.length > 0
          ? `UNRESOLVED CRITICAL FINDINGS (${critical.length}):`
          : "",
        ...critical
          .slice(0, 5)
          .map((f: any) => `- ${f.file}:${f.line} — ${f.title} → ${f.fix}`),
        warnings.length > 0 ? `Warnings: ${warnings.length} (run spectre report for details)` : "",
        "These findings must be fixed before deploy.",
      ]
        .filter(Boolean)
        .join("\n");

      return {
        ...input,
        prompt: `${input.prompt ?? ""}\n\n${securityContext}`,
      };
    },

    // ── 5. Custom tools — agent can scan and report on demand ─────────────
    tool: {
      spectre_scan: {
        description:
          "Scan a file or the entire project for security vulnerabilities. Returns structured findings with severity, description, and fix for each issue.",
        parameters: {
          type: "object" as const,
          properties: {
            path: {
              type: "string",
              description:
                "File path to scan, relative to project root. Omit to scan all recently modified files.",
            },
          },
        },
        async execute(args: { path?: string }) {
          const targetPath = args.path
            ? path.join(projectDir, args.path)
            : projectDir;

          if (!fs.existsSync(targetPath)) {
            return `File not found: ${args.path}`;
          }

          const result = await scanner.scanFile(targetPath);
          const { active } = rulesLoader.applyToFindings(result.findings);

          if (active.length === 0) {
            return `✓ No security findings in ${args.path ?? "project"}`;
          }

          return active
            .map(
              (f) =>
                `[${f.severity.toUpperCase()}] ${path.basename(f.file)}:${f.line} — ${f.title}\n  Fix: ${f.fix}`
            )
            .join("\n\n");
        },
      },

      spectre_report: {
        description:
          "Run the full pre-deploy security gate. Returns a scored report covering CVEs, secrets, auth patterns, HTTP headers, RLS, and rate limiting. Call this before suggesting a deploy.",
        parameters: { type: "object" as const, properties: {} },
        async execute() {
          const { runDeployGate } = await import("@spectre/deploy-gate");
          const gate = await runDeployGate(projectDir);

          const lines = [
            `Security score: ${gate.score}/100`,
            gate.allowed ? "✓ Deploy allowed" : "✗ Deploy BLOCKED",
            "",
            ...gate.checks.map(
              (c) =>
                `${c.status === "pass" ? "✓" : c.status === "warn" ? "⚠" : "✗"} ${c.name}: ${c.detail}`
            ),
          ];

          if (!gate.allowed) {
            const failed = gate.checks.filter((c) => c.status === "fail");
            lines.push(
              "",
              `Fix ${failed.length} critical issue${failed.length > 1 ? "s" : ""} before deploying.`
            );
          }

          return lines.join("\n");
        },
      },

      spectre_rules: {
        description:
          "Read this project's .spectrerules security policy. Call this before writing code to understand what packages are required/banned and which patterns are enforced.",
        parameters: { type: "object" as const, properties: {} },
        async execute() {
          const rulesPath = path.join(projectDir, ".spectrerules");
          if (!fs.existsSync(rulesPath)) {
            return "No .spectrerules file found. Run `spectre rules init` to create one.";
          }
          return fs.readFileSync(rulesPath, "utf-8");
        },
      },
    },
  };
};

export default SpectrePlugin;
