import type { ToolDefinition } from "@spectre-agent/shared";

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "read",
    description: "Read a file from the project. Returns contents with line numbers.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to project root or absolute" },
      },
      required: ["path"],
    },
  },
  {
    name: "write",
    description:
      "Create or overwrite a file. Contents are security-scanned; critical findings block the write.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to project root or absolute" },
        content: { type: "string", description: "Full file contents to write" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit",
    description:
      "Replace an exact string in a file. Result is security-scanned; critical findings block the edit.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        old_string: { type: "string", description: "Exact text to find" },
        new_string: { type: "string", description: "Replacement text" },
      },
      required: ["path", "old_string", "new_string"],
    },
  },
  {
    name: "bash",
    description: "Run a shell command in the project directory. Prefer non-interactive commands.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
      },
      required: ["command"],
    },
  },
  {
    name: "grep",
    description: "Search file contents with a regex pattern (ripgrep if available).",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string", description: "Directory or file to search (default: project root)" },
        glob: { type: "string", description: "Optional glob filter e.g. *.ts" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "glob",
    description: "Find files matching a glob pattern under the project.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern e.g. **/*.ts" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "scan",
    description:
      "Run Spectre's security scanner (Semgrep rules + secret detection) on a file or the whole project. " +
      "Returns findings with severity, location, and fix guidance. Use this to answer 'scan this repo', " +
      "to check a file before/after editing, and to verify the project is clean. Never re-implement " +
      "security scanning with grep/bash — this tool is the verified engine.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File or directory to scan, relative to project root (default: whole project)",
        },
      },
    },
  },
  {
    name: "haunt",
    description:
      "Run a Haunt security audit of this project (HAUNT.md): deterministic candidate scan, read-only investigator agents, fresh-context revalidation, and a plain-language traffic-light report. Haunt never modifies code. Use when the user asks to audit, haunt, or security-check the project. Long-running; spend is hard-capped.",
    parameters: {
      type: "object",
      properties: {
        max_cost_usd: { type: "number", description: "Hard spend cap in USD (default 10)" },
        max_candidates: { type: "number", description: "Cap the candidate queue (default 200)" },
        dry_run: { type: "boolean", description: "Only list candidates; make no model calls (default false)" },
      },
      required: [],
    },
  },
  {
    name: "retrieve",
    description:
      "Retrieve a full tool output that was CCR-compressed. Pass the cache_id from a compressed tool result footer. " +
      "Use when you need the omitted lines/hits that were summarized.",
    parameters: {
      type: "object",
      properties: {
        cache_id: {
          type: "string",
          description: "CCR cache id from a previous compressed tool result",
        },
      },
      required: ["cache_id"],
    },
  },
];
