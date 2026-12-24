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
 *       "args": ["@spectre-agent/mcp"]
 *     }
 *   }
 * }
 *
 * Usage in opencode.json:
 * {
 *   "mcp": {
 *     "spectre": {
 *       "type": "local",
 *       "command": ["npx", "@spectre-agent/mcp"]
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
import { scanFile, defaultRulesDir } from "@spectre-agent/scanner";
import { SpectreRulesLoader } from "@spectre-agent/rules";
import { runDeployGate } from "@spectre-agent/deploy-gate";
import { runHaunt, runHauntDryRun } from "@spectre-agent/agent";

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
      name: "haunt",
      description:
        "Run a Haunt security audit (HAUNT.md): deterministic candidate scan, read-only investigator agents, fresh-context revalidation, plain-language traffic-light report. Haunt never modifies code. Caps are REQUIRED arguments — an uncapped run cannot be started through MCP.",
      inputSchema: {
        type: "object",
        properties: {
          max_cost_usd: { type: "number", description: "Hard spend cap in USD (required)" },
          max_candidates: { type: "number", description: "Cap the candidate queue (default 200)" },
          max_duration_minutes: { type: "number", description: "Hard duration cap in minutes (default 30)" },
          dry_run: { type: "boolean", description: "Only list candidates; make no model calls" },
        },
        required: ["max_cost_usd"],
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
  ],
}));

// ─── Tool handlers ────────────────────────────────────────────────────────────

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case "haunt": {
      const maxCostUsd = typeof args?.max_cost_usd === "number" ? args.max_cost_usd : undefined;
      if (maxCostUsd === undefined) {
        return {
          content: [{ type: "text", text: "haunt requires max_cost_usd — uncapped runs are not allowed via MCP." }],
          isError: true,
        };
      }
      try {
        if (args?.dry_run === true) {
          const { run, dir } = runHauntDryRun(projectDir, {
            maxCostUsd,
            maxCandidates: typeof args?.max_candidates === "number" ? args.max_candidates : undefined,
          });
          return {
            content: [{
              type: "text",
              text: `Haunt dry run ${run.hauntId}: ${run.candidateCount} candidates queued, no model calls made. State: ${dir}`,
            }],
          };
        }
        const result = await runHaunt(projectDir, {
          maxCostUsd,
          maxCandidates: typeof args?.max_candidates === "number" ? args.max_candidates : undefined,
          maxDurationMinutes: typeof args?.max_duration_minutes === "number" ? args.max_duration_minutes : undefined,
        });
        const r = result.report;
        return {
          content: [{
            type: "text",
            text:
              `Haunt ${result.run.hauntId}: ${r.trafficLight} — confirmed ${r.confirmed.length}, unverified ${r.unverified.length}, ` +
              `needs-human ${r.needsHuman.length}, refuted ${r.refuted.length}, dismissed ${r.dismissed.length}, errors ${r.errors.length}. ` +
              `Spend $${result.spendUsd.toFixed(4)}${result.capped ? " (capped — partial)" : ""}. Report: ${result.dir}/report.md`,
          }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Haunt failed: ${err?.message ?? String(err)}` }],
          isError: true,
        };
      }
    }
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

      const result = scanFile(filePath, defaultRulesDir());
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
