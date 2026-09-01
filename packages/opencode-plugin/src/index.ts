import { tool, type Plugin } from "@opencode-ai/plugin";
import { ScannerDaemon, scanFile, defaultRulesDir } from "@spectre-agent/scanner";
import { SpectreRulesLoader } from "@spectre-agent/rules";
import * as path from "path";
import * as fs from "fs";

// ─── Spectre OpenCode plugin ──────────────────────────────────────────────────
// Registered in opencode.json: { "plugin": ["@spectre-agent/opencode-plugin"] }
// (or an absolute path to this built file while unpublished — `spectre guard`
// wires that up for you).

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

const WRITE_TOOLS = ["write", "edit", "apply_patch"];

export const SpectrePlugin: Plugin = async (input) => {
  const projectDir = input.directory ?? process.cwd();
  const rulesLoader = new SpectreRulesLoader(projectDir);
  const rules = rulesLoader.load();
  const z = tool.schema;

  const log = (level: "info" | "warn" | "error", message: string) =>
    void input.client.app
      .log({ body: { service: "spectre", level, message } })
      .catch(() => {});

  // Background watcher keeps .spectre-scan-results.json fresh for the
  // compaction hook; ad-hoc scans use scanFile directly. NO initial sweep:
  // this runs inside the OpenCode process and a synchronous sweep would
  // freeze the TUI (semgrep runs via spawnSync per file).
  const rulesDir = defaultRulesDir();
  let scanner: ScannerDaemon | null = null;
  try {
    scanner = new ScannerDaemon(
      projectDir,
      rulesDir,
      path.join(projectDir, ".spectre-scan-results.json")
    );
    scanner.start({ initialScan: false });
    log("info", "security scanner active");
  } catch (err: any) {
    // A scanner failure must never brick the host agent.
    log("error", `scanner failed to start: ${err?.message ?? err}`);
  }

  // Reconstruct post-edit content for scanning (best effort).
  function contentBeingWritten(args: any): { filePath: string; content: string } | null {
    const filePath: string = args?.filePath ?? args?.file_path ?? args?.path ?? "";
    if (!filePath) return null;
    if (typeof args?.content === "string") return { filePath, content: args.content };

    // Edit-style tools: apply the edit to the on-disk file
    const abs = path.isAbsolute(filePath) ? filePath : path.join(projectDir, filePath);
    if (typeof args?.newString === "string" && typeof args?.oldString === "string" && fs.existsSync(abs)) {
      const current = fs.readFileSync(abs, "utf-8");
      return { filePath, content: current.replace(args.oldString, args.newString) };
    }
    if (typeof args?.new_str === "string" && typeof args?.old_str === "string" && fs.existsSync(abs)) {
      const current = fs.readFileSync(abs, "utf-8");
      return { filePath, content: current.replace(args.old_str, args.new_str) };
    }
    return null;
  }

  return {
    // ── 1. Inject security context into every LLM call ────────────────────
    "experimental.chat.system.transform": async (_input, output) => {
      const addition = [
        SECURITY_SYSTEM_PROMPT,
        rules.blockOn !== "critical"
          ? `This project blocks on ${rules.blockOn} severity and above.`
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
      output.system = [...(output.system ?? []), addition];
    },

    // ── 2. Intercept writes — scan before the file hits disk ──────────────
    "tool.execute.before": async (input, output) => {
      if (!WRITE_TOOLS.includes(input.tool)) return;

      const scanInput = contentBeingWritten(output?.args ?? {});
      if (!scanInput) return;

      const ext = path.extname(scanInput.filePath) || ".ts";
      const tmpPath = path.join(
        projectDir,
        `.spectre-tmp-${process.pid}-${Date.now()}${ext}`
      );
      fs.writeFileSync(tmpPath, scanInput.content, "utf-8");

      let result;
      try {
        result = scanFile(tmpPath, rulesDir);
      } finally {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      }

      const { active, blocked } = rulesLoader.applyToFindings(result.findings);

      if (blocked) {
        const criticalFindings = active.filter((f) => f.severity === "critical");
        const summary = criticalFindings
          .slice(0, 3)
          .map((f) => `• ${f.title} → ${f.fix}`)
          .join("\n");
        // Throwing fails the tool call — the agent sees why and can fix it.
        throw new Error(
          `[Spectre] Write blocked — ${criticalFindings.length} critical finding${criticalFindings.length > 1 ? "s" : ""} in ${path.basename(scanInput.filePath)}:\n${summary}\n\nFix these issues before writing the file.`
        );
      }

      const warnings = active.filter((f) => f.severity === "warning");
      if (warnings.length > 0) {
        log(
          "warn",
          `${warnings.length} warning(s) in ${path.basename(scanInput.filePath)}: ${warnings.map((f) => f.title).join(", ")}`
        );
      }
    },

    // ── 3. Post-write: log findings to session ────────────────────────────
    "tool.execute.after": async (input, output) => {
      if (!WRITE_TOOLS.includes(input.tool)) return;
      const filePath: string = input.args?.filePath ?? input.args?.file_path ?? input.args?.path ?? "";
      if (!filePath) return;

      const abs = path.isAbsolute(filePath) ? filePath : path.join(projectDir, filePath);
      if (!fs.existsSync(abs)) return;

      const result = scanFile(abs, rulesDir);
      const { active } = rulesLoader.applyToFindings(result.findings);
      if (active.length > 0) {
        log(
          "info",
          `${path.basename(abs)}: ${active.length} finding(s) — run spectre scan for details`
        );
      }
    },

    // ── 4. Compaction — carry the security posture forward ────────────────
    "experimental.session.compacting": async (_input, output) => {
      const resultsPath = path.join(projectDir, ".spectre-scan-results.json");
      if (!fs.existsSync(resultsPath)) return;

      const results = JSON.parse(fs.readFileSync(resultsPath, "utf-8"));
      const allFindings = Object.values(results).flatMap(
        (r: any) => r.findings ?? []
      );
      if (allFindings.length === 0) return;

      const critical = allFindings.filter((f: any) => f.severity === "critical");
      const warnings = allFindings.filter((f: any) => f.severity === "warning");

      const context = [
        "## Spectre security context (carry forward)",
        critical.length > 0
          ? `UNRESOLVED CRITICAL FINDINGS (${critical.length}):`
          : "",
        ...critical
          .slice(0, 5)
          .map((f: any) => `- ${f.file}:${f.line} — ${f.title} → ${f.fix}`),
        warnings.length > 0
          ? `Warnings: ${warnings.length} (run spectre scan for details)`
          : "",
        "These findings must be fixed before deploy.",
      ]
        .filter(Boolean)
        .join("\n");

      output.context = [...(output.context ?? []), context];
    },

    // ── 5. On-demand tools for the agent ──────────────────────────────────
    tool: {
      spectre_scan: tool({
        description:
          "Scan a file or the entire project for security vulnerabilities. Returns structured findings with severity, description, and fix for each issue.",
        args: {
          path: z
            .string()
            .optional()
            .describe("File path to scan, relative to project root. Omit to scan the project directory."),
        },
        async execute(args, ctx) {
          const base = ctx.directory ?? projectDir;
          const targetPath = args.path ? path.join(base, args.path) : base;

          if (!fs.existsSync(targetPath)) {
            return `File not found: ${args.path}`;
          }

          const result = scanFile(targetPath, rulesDir);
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
      }),

      spectre_report: tool({
        description:
          "Run the full pre-deploy security gate. Returns a scored report covering CVEs, secrets, auth patterns, HTTP headers, RLS, and rate limiting. Call this before suggesting a deploy.",
        args: {},
        async execute(_args, ctx) {
          const { runDeployGate } = await import("@spectre-agent/deploy-gate");
          const gate = await runDeployGate(ctx.directory ?? projectDir);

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
      }),

      spectre_rules: tool({
        description:
          "Read this project's .spectrerules security policy. Call this before writing code to understand what packages are required/banned and which patterns are enforced.",
        args: {},
        async execute() {
          const rulesPath = path.join(projectDir, ".spectrerules");
          if (!fs.existsSync(rulesPath)) {
            return "No .spectrerules file found. Run `spectre init` to create one.";
          }
          return fs.readFileSync(rulesPath, "utf-8");
        },
      }),
    },

    // ── Cleanup ────────────────────────────────────────────────────────────
    dispose: async () => {
      scanner?.stop();
    },
  };
};

export default SpectrePlugin;
