import * as fs from "fs";
import * as path from "path";
import type {
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  HauntCandidate,
  ProviderId,
  ToolDefinition,
  Verdict,
} from "@spectre-agent/shared";
import { redactSecretsInText, scanFile } from "@spectre-agent/scanner";
import { estimateCostUsd } from "@spectre-agent/providers";
import { INVESTIGATOR_SYSTEM, buildCandidatePrompt } from "./prompts";
import { extractVerdictJson, validateVerdict } from "./verdict";

// ─── Read-only investigator (HAUNT.md §7.2) ──────────────────────────────────
// Tools are read/grep/glob/scan ONLY — there is no write path in this module
// at all. Every tool result is secret-redacted and size-capped before it
// goes back to the model (§10). The completer is injectable for tests.

export type CompleteFn = (
  req: CompletionRequest,
  opts: { provider?: ProviderId }
) => Promise<CompletionResult>;

export const INVESTIGATOR_TOOLS: ToolDefinition[] = [
  {
    name: "read",
    description: "Read a file in the project (line-numbered). Paths are project-relative.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        offset: { type: "number", description: "1-based start line" },
        limit: { type: "number", description: "max lines (default 200)" },
      },
      required: ["path"],
    },
  },
  {
    name: "grep",
    description: "Search file contents (regex) across the project. Returns file:line matches.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string", description: "optional subdirectory, project-relative" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "glob",
    description: "List project files matching a glob pattern like src/**/*.ts",
    parameters: {
      type: "object",
      properties: { pattern: { type: "string" } },
      required: ["pattern"],
    },
  },
  {
    name: "scan",
    description: "Run Spectre's scanner (Semgrep + secrets) on one file and return its findings.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
];

const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".spectre", "coverage", ".turbo",
]);
const MAX_TOOL_OUTPUT = 12_000;
const MAX_ROUNDS = 12;

function jail(projectDir: string, rel: string): string | null {
  const abs = path.resolve(projectDir, rel);
  const root = path.resolve(projectDir);
  return abs === root || abs.startsWith(root + path.sep) ? abs : null;
}

function cap(text: string): string {
  const redacted = redactSecretsInText(text);
  return redacted.length > MAX_TOOL_OUTPUT
    ? redacted.slice(0, MAX_TOOL_OUTPUT) + "\n[truncated]"
    : redacted;
}

function walkFiles(root: string, base: string, out: string[], limit: number): void {
  if (out.length >= limit) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= limit) return;
    const full = path.join(base, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walkFiles(root, full, out, limit);
    } else if (e.isFile()) {
      out.push(path.relative(root, full));
    }
  }
}

const GLOBSTAR = "\uE000";

function globToRegExp(pattern: string): RegExp {
  const esc = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, GLOBSTAR)
    .replace(/\*/g, "[^/]*")
    .split(GLOBSTAR)
    .join(".*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${esc}$`);
}

export function runInvestigatorTool(
  projectDir: string,
  name: string,
  args: Record<string, unknown>
): string {
  switch (name) {
    case "read": {
      const abs = jail(projectDir, String(args.path ?? ""));
      if (!abs) return "error: path escapes the project";
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return "error: no such file";
      const lines = fs.readFileSync(abs, "utf8").split("\n");
      const offset = Math.max(1, Number(args.offset ?? 1));
      const limit = Math.min(500, Number(args.limit ?? 200));
      const slice = lines.slice(offset - 1, offset - 1 + limit);
      return cap(slice.map((l, i) => `${offset + i}: ${l}`).join("\n"));
    }
    case "grep": {
      const pattern = String(args.pattern ?? "");
      if (!pattern) return "error: pattern required";
      let re: RegExp;
      try {
        re = new RegExp(pattern);
      } catch {
        re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      }
      const base = args.path ? jail(projectDir, String(args.path)) : path.resolve(projectDir);
      if (!base || !fs.existsSync(base)) return "error: no such path";
      const files: string[] = [];
      walkFiles(projectDir, base, files, 4000);
      const hits: string[] = [];
      for (const rel of files) {
        if (hits.length >= 50) break;
        let content: string;
        try {
          content = fs.readFileSync(path.join(projectDir, rel), "utf8");
        } catch {
          continue;
        }
        if (content.length > 512_000) continue;
        const lines = content.split("\n");
        for (let i = 0; i < lines.length && hits.length < 50; i++) {
          if (re.test(lines[i])) hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
        }
      }
      return cap(hits.length ? hits.join("\n") : "no matches");
    }
    case "glob": {
      const re = globToRegExp(String(args.pattern ?? "**/*"));
      const files: string[] = [];
      walkFiles(projectDir, path.resolve(projectDir), files, 4000);
      const matches = files.filter((f) => re.test(f)).slice(0, 100);
      return cap(matches.length ? matches.join("\n") : "no files match");
    }
    case "scan": {
      const abs = jail(projectDir, String(args.path ?? ""));
      if (!abs) return "error: path escapes the project";
      const result = scanFile(abs);
      if (result.findings.length === 0) return "no findings";
      return cap(
        result.findings
          .map((f) => `${path.relative(projectDir, f.file)}:${f.line} [${f.severity}] ${f.rule} — ${f.title}`)
          .join("\n")
      );
    }
    default:
      return `error: unknown tool '${name}' — investigators have read, grep, glob, scan only`;
  }
}

export interface InvestigationResult {
  verdict: Verdict | null;
  error?: string;
  usage: { inputTokens: number; outputTokens: number };
  costUsd: number;
  rounds: number;
}

export async function investigateCandidate(
  candidate: HauntCandidate,
  ctx: {
    projectDir: string;
    model: string;
    provider?: ProviderId;
    complete: CompleteFn;
    maxRounds?: number;
  }
): Promise<InvestigationResult> {
  const usage = { inputTokens: 0, outputTokens: 0 };
  const messages: ChatMessage[] = [
    { role: "user", content: buildCandidatePrompt(candidate) },
  ];
  let verdictAttempts = 0;
  let rounds = 0;

  const finish = (verdict: Verdict | null, error?: string): InvestigationResult => ({
    verdict,
    error,
    usage,
    costUsd: estimateCostUsd(ctx.model, usage.inputTokens, usage.outputTokens),
    rounds,
  });

  for (let round = 0; round < (ctx.maxRounds ?? MAX_ROUNDS); round++) {
    rounds++;
    const res = await ctx.complete(
      {
        model: ctx.model,
        system: INVESTIGATOR_SYSTEM,
        messages,
        tools: INVESTIGATOR_TOOLS,
        maxTokens: 4096,
      },
      { provider: ctx.provider }
    );
    usage.inputTokens += res.usage.inputTokens;
    usage.outputTokens += res.usage.outputTokens;
    const msg = res.message;
    messages.push(msg);

    if (msg.toolCalls?.length) {
      for (const tc of msg.toolCalls) {
        let out: string;
        try {
          out = runInvestigatorTool(ctx.projectDir, tc.name, tc.arguments ?? {});
        } catch (err: any) {
          out = `error: ${err.message}`;
        }
        messages.push({ role: "tool", toolCallId: tc.id, name: tc.name, content: out });
      }
      continue;
    }

    // No tool calls → this message must be the verdict.
    verdictAttempts++;
    const raw = extractVerdictJson(msg.content ?? "");
    const validation = raw
      ? validateVerdict(raw, candidate.id)
      : { ok: false as const, errors: ["no JSON verdict object found in the response"] };
    if (validation.ok) {
      return finish({ ...validation.verdict, model: ctx.model });
    }
    if (verdictAttempts >= 2) {
      return finish(null, `malformed verdict after one retry: ${validation.errors.join("; ")}`);
    }
    messages.push({
      role: "user",
      content:
        `That verdict was rejected: ${validation.errors.join("; ")}. ` +
        `Reply with ONLY the corrected JSON verdict object.`,
    });
  }
  return finish(null, `investigator exceeded ${ctx.maxRounds ?? MAX_ROUNDS} rounds without a verdict`);
}
