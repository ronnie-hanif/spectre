#!/usr/bin/env node
/**
 * Spectre MCP server
 * Exposes scan, deploy gate, and rules as MCP tools for Claude Code,
 * OpenCode (via MCP config), or any MCP-compatible agent.
 *
 * Usage in .claude/settings.json:
 * {
 *   "mcpServers": {
 *     "spectre": {
 *       "command": "npx",
 *       "args": ["@spectre/mcp"]
 *     }
 *   }
 * }
 *
 * Usage in opencode.json:
 * {
 *   "mcp": {
 *     "spectre": {
 *       "type": "local",
 *       "command": ["npx", "@spectre/mcp"]
 *     }
 *   }
 * }
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import * as path from "path";
import * as fs from "fs";
import { ScannerDaemon } from "@spectre/scanner";
import { SpectreRulesLoader } from "@spectre/rules";
import { runDeployGate } from "@spectre/deploy-gate";

const projectDir = process.cwd();

const server = new Server(
  { name: "spectre", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

// ─── Tool definitions ─────────────────────────────────────────────────────────

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "spectre_scan",
      description:
        "Scan a file for security vulnerabilities using Spectre's rule engine. " +
        "Detects SQL injection, hardcoded secrets, missing RLS, weak auth patterns, XSS, " +
        "race conditions, and missing rate limiting. Call before writing to understand risk, " +
        "or after to verify a file is clean.",
      inputSchema: {
        type: "object",
        properties: {
          file: {
            type: "string",
            description: "File path relative to project root",
          },
        },
        required: ["file"],
      },
    },
    {
      name: "spectre_deploy_gate",
      description:
        "Run the full pre-deploy security gate. Checks CVEs, secrets, auth patterns, " +
        "HTTP headers, RLS, rate limiting, and CAPTCHA. Returns a score (0-100) and " +
        "blocks list. Always call this before recommending a deploy.",
      inputSchema: {
        type: "object",
        properties: {},
      },
    },
    {
      name: "spectre_rules",
      description:
        "Read the project's .spectrerules security policy. Shows required/banned packages, " +
        "suppressed rules, auth requirements, and block threshold. Call at session start " +
        "to understand what security constraints apply to this project.",
      inputSchema: {
        type: "object",
        properties: {},
      },
    },
    {
      name: "spectre_memory",
      description:
        "Read the project's security memory — previous findings, what was fixed, " +
        "regressions, and the current posture score. Useful for understanding the " +
        "security history of a codebase before making changes.",
      inputSchema: {
        type: "object",
        properties: {},
      },
    },
  ],
}));

// ─── Tool handlers ────────────────────────────────────────────────────────────

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case "spectre_scan": {
      const filePath = path.join(projectDir, args?.file as string);

      if (!fs.existsSync(filePath)) {
        return {
          content: [
            { type: "text", text: `File not found: ${args?.file}` },
          ],
          isError: true,
        };
      }

      const scanner = new ScannerDaemon(
        projectDir,
        path.join(__dirname, "../../scanner/rules"),
        path.join(projectDir, ".spectre-scan-results.json")
      );

      const result = await scanner.scanFile(filePath);
      const rulesLoader = new SpectreRulesLoader(projectDir);
      rulesLoader.load();
      const { active } = rulesLoader.applyToFindings(result.findings);

      if (active.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `✓ No security findings in ${args?.file} (scanned in ${result.durationMs}ms)`,
            },
          ],
        };
      }

      const output = [
        `Found ${active.length} finding${active.length > 1 ? "s" : ""} in ${args?.file}:`,
        "",
        ...active.map(
          (f) =>
            `[${f.severity.toUpperCase()}] Line ${f.line} — ${f.title}\n` +
            `  ${f.description}\n` +
            `  Fix: ${f.fix}` +
            (f.cwe ? `\n  CWE: ${f.cwe}` : "") +
            (f.owasp ? `\n  OWASP: ${f.owasp}` : "")
        ),
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    }

    case "spectre_deploy_gate": {
      const gate = await runDeployGate(projectDir);

      const lines = [
        `## Spectre security gate`,
        `Score: ${gate.score}/100  ${gate.allowed ? "✓ Deploy allowed" : "✗ Deploy BLOCKED"}`,
        "",
        ...gate.checks.map((c) => {
          const icon =
            c.status === "pass" ? "✓" : c.status === "warn" ? "⚠" : "✗";
          return (
            `${icon} ${c.name}: ${c.detail}` +
            (c.fix && c.status !== "pass" ? `\n  → ${c.fix}` : "")
          );
        }),
      ];

      if (!gate.allowed) {
        const failed = gate.checks.filter((c) => c.status === "fail");
        lines.push(
          "",
          `⛔ ${failed.length} critical issue${failed.length > 1 ? "s" : ""} must be fixed before deploy.`
        );
      }

      return {
        content: [{ type: "text", text: lines.join("\n") }],
      };
    }

    case "spectre_rules": {
      const rulesPath = path.join(projectDir, ".spectrerules");

      if (!fs.existsSync(rulesPath)) {
        return {
          content: [
            {
              type: "text",
              text:
                "No .spectrerules file found in this project.\n" +
                "Run `spectre rules init` to create one with sensible defaults.",
            },
          ],
        };
      }

      const content = fs.readFileSync(rulesPath, "utf-8");
      return { content: [{ type: "text", text: content }] };
    }

    case "spectre_memory": {
      const memDir = path.join(
        process.env.HOME ?? "",
        ".spectre",
        "memory"
      );
      const projectId = require("crypto")
        .createHash("sha256")
        .update(projectDir)
        .digest("hex")
        .slice(0, 16);
      const memPath = path.join(memDir, `${projectId}.json`);

      if (!fs.existsSync(memPath)) {
        return {
          content: [
            {
              type: "text",
              text: "No security memory found for this project. Start a `spectre start` session to begin tracking.",
            },
          ],
        };
      }

      const memory = JSON.parse(fs.readFileSync(memPath, "utf-8"));
      const active = Object.values(memory.findings ?? {}).filter(
        (f: any) => f.status === "active"
      );
      const fixed = memory.posture?.fixedTotal ?? 0;
      const regressions = memory.posture?.regressions ?? 0;

      const lines = [
        `## Spectre security memory — ${path.basename(projectDir)}`,
        `Last updated: ${memory.lastUpdated ?? "unknown"}`,
        "",
        `Active findings: ${active.length}`,
        `Fixed to date:   ${fixed}`,
        regressions > 0 ? `Regressions:     ${regressions}` : "",
        "",
      ];

      if (active.length > 0) {
        lines.push("Active findings:");
        (active as any[]).slice(0, 8).forEach((f: any) => {
          lines.push(
            `  [${f.severity.toUpperCase()}] ${path.basename(f.file)} — ${f.title} (first seen: ${f.firstSeen?.slice(0, 10)})`
          );
        });
      }

      if (memory.compactedContext) {
        lines.push("", "Recent session context:", memory.compactedContext);
      }

      return {
        content: [{ type: "text", text: lines.filter(Boolean).join("\n") }],
      };
    }

    default:
      return {
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
        isError: true,
      };
  }
});

// ─── Start ────────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
