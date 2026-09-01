import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import type { ToolName } from "@spectre-agent/shared";

export type CompressKind = "log" | "grep" | "read" | "scan" | "json" | "text" | "passthrough";

export interface CompressResult {
  /** Text sent to the model */
  compressed: string;
  /** True when original was stored for retrieve */
  cached: boolean;
  cacheId?: string;
  kind: CompressKind;
  originalBytes: number;
  compressedBytes: number;
  savingsRatio: number;
  /** Which lazy tier was used */
  tier: "direct" | "truncate" | "ccr";
}

/** Lazy CCR tiers (bytes) — avoid full cache machinery for small outputs. */
export const CCR_DIRECT_MAX = 8 * 1024;
export const CCR_TRUNCATE_MAX = 40 * 1024;

const DEFAULT_BUDGET = 6_000; // chars ~ soft budget for model-bound tool output
const GREP_MAX_HITS = 40;
const READ_HEAD_LINES = 80;
const READ_TAIL_LINES = 40;
const LOG_HEAD = 30;
const LOG_TAIL = 80;

/**
 * Content-aware compression for tool outputs (Headroom-inspired CCR).
 *
 * Lazy tiers:
 *   < 8 KB  → direct context (no compression / cache)
 *   8–40 KB → intelligent truncation/summarization without cache_id
 *   > 40 KB → CCR compression + cache_id under runDir/tool-cache/
 */
export function compressToolOutput(
  tool: ToolName,
  output: string,
  opts: {
    runDir?: string | null;
    toolCallId?: string;
    budget?: number;
  } = {}
): CompressResult {
  const budget = opts.budget ?? DEFAULT_BUDGET;
  const originalBytes = Buffer.byteLength(output, "utf8");

  // Never compress blocked/security/validate messages — model must see them fully
  if (
    output.includes("WRITE BLOCKED") ||
    output.includes("EDIT BLOCKED") ||
    output.includes("VALIDATE_PRE") ||
    output.includes("PATH JAIL") ||
    output.includes("HARNESS BLOCKED") ||
    output.includes("Permission denied") ||
    output.includes("BLOCKED:")
  ) {
    return passthrough(output, "passthrough", originalBytes, "direct");
  }

  if (tool === "write" || tool === "edit" || tool === "retrieve") {
    return passthrough(output, "passthrough", originalBytes, "direct");
  }

  // Tier 1: small outputs stay verbatim
  if (originalBytes < CCR_DIRECT_MAX) {
    return passthrough(output, "passthrough", originalBytes, "direct");
  }

  let kind: CompressKind = "text";
  let compressed = output;

  if (tool === "bash") {
    kind = "log";
    compressed = compressLog(output, budget);
  } else if (tool === "grep") {
    kind = "grep";
    compressed = compressGrep(output, budget);
  } else if (tool === "read") {
    kind = "read";
    compressed = compressRead(output, budget);
  } else if (tool === "scan") {
    kind = "scan";
    compressed = compressScan(output, budget);
  } else if (tool === "glob") {
    kind = "text";
    compressed = compressLines(output, 120, budget);
  } else if (looksLikeJson(output)) {
    kind = "json";
    compressed = compressJson(output, budget);
  } else {
    compressed = compressText(output, budget);
  }

  let body = compressed;
  if (body.length >= output.length * 0.95) {
    if (output.length <= budget) {
      return passthrough(output, kind, originalBytes, "direct");
    }
    body = truncateHard(output, budget);
  }

  const compressedBytes = Buffer.byteLength(body, "utf8");
  const savingsRatio =
    originalBytes === 0 ? 0 : 1 - compressedBytes / originalBytes;

  // Tier 2: mid-size — truncate/summarize without cache machinery
  if (originalBytes <= CCR_TRUNCATE_MAX || !opts.runDir || compressedBytes >= originalBytes) {
    return {
      compressed: body,
      cached: false,
      kind,
      originalBytes,
      compressedBytes,
      savingsRatio: Math.max(0, savingsRatio),
      tier: "truncate",
    };
  }

  // Tier 3: large — CCR cache + retrieve footer
  const cacheId = storeOriginal(opts.runDir, output, opts.toolCallId);
  const footer =
    `\n\n[CCR: compressed ${originalBytes}→${compressedBytes} bytes` +
    ` (${Math.round(savingsRatio * 100)}% saved). ` +
    `Full output: retrieve cache_id="${cacheId}"]`;

  return {
    compressed: body + footer,
    cached: true,
    cacheId,
    kind,
    originalBytes,
    compressedBytes,
    savingsRatio,
    tier: "ccr",
  };
}

export function retrieveCached(runDir: string, cacheId: string): string | null {
  const safe = cacheId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe || safe !== cacheId) return null;
  const file = path.join(runDir, "tool-cache", `${safe}.txt`);
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, "utf8");
}

export function listCached(runDir: string): Array<{ id: string; bytes: number }> {
  const dir = path.join(runDir, "tool-cache");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".txt"))
    .map((f) => {
      const id = f.replace(/\.txt$/, "");
      const st = fs.statSync(path.join(dir, f));
      return { id, bytes: st.size };
    });
}

function storeOriginal(runDir: string, original: string, toolCallId?: string): string {
  const dir = path.join(runDir, "tool-cache");
  fs.mkdirSync(dir, { recursive: true });
  const id =
    (toolCallId && toolCallId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)) ||
    crypto.randomBytes(6).toString("hex");
  const unique = fs.existsSync(path.join(dir, `${id}.txt`))
    ? `${id}-${crypto.randomBytes(3).toString("hex")}`
    : id;
  fs.writeFileSync(path.join(dir, `${unique}.txt`), original, "utf8");
  fs.appendFileSync(
    path.join(dir, "index.jsonl"),
    JSON.stringify({
      id: unique,
      bytes: Buffer.byteLength(original, "utf8"),
      ts: new Date().toISOString(),
    }) + "\n"
  );
  return unique;
}

function passthrough(
  output: string,
  kind: CompressKind,
  originalBytes: number,
  tier: CompressResult["tier"]
): CompressResult {
  return {
    compressed: output,
    cached: false,
    kind,
    originalBytes,
    compressedBytes: originalBytes,
    savingsRatio: 0,
    tier,
  };
}

function compressLog(output: string, budget: number): string {
  const lines = output.split("\n");
  if (
    lines.length <= LOG_HEAD + LOG_TAIL &&
    Buffer.byteLength(output, "utf8") <= budget
  ) {
    return output;
  }

  const important = lines.filter((l) =>
    /\b(error|fail|fatal|exception|warn|critical|denied|blocked)\b/i.test(l)
  );
  const head = lines.slice(0, LOG_HEAD);
  const tail = lines.slice(-LOG_TAIL);
  const merged = dedupeLines([...head, "…", ...important.slice(0, 40), "…", ...tail]);
  let text = merged.join("\n");
  if (Buffer.byteLength(text, "utf8") > budget) {
    text = truncateHard(text, budget);
  }
  return text;
}

function compressGrep(output: string, budget: number): string {
  if (output.includes("(no matches)")) return output;
  const lines = output.split("\n").filter(Boolean);
  if (lines.length <= GREP_MAX_HITS && Buffer.byteLength(output, "utf8") <= budget) {
    return output;
  }
  const byFile = new Map<string, string[]>();
  for (const line of lines) {
    const idx = line.indexOf(":");
    const file = idx === -1 ? "(unknown)" : line.slice(0, idx);
    const rest = idx === -1 ? line : line.slice(idx + 1);
    const arr = byFile.get(file) ?? [];
    if (arr.length < 5) arr.push(rest);
    byFile.set(file, arr);
  }
  const parts: string[] = [
    `${lines.length} hits across ${byFile.size} files (showing ≤5/file, ≤${GREP_MAX_HITS} files):`,
  ];
  let n = 0;
  for (const [file, hits] of byFile) {
    if (n >= GREP_MAX_HITS) {
      parts.push(`… +${byFile.size - n} more files`);
      break;
    }
    parts.push(`${file}:`);
    for (const h of hits) parts.push(`  ${h}`);
    n++;
  }
  return truncateHard(parts.join("\n"), budget);
}

function compressRead(output: string, budget: number): string {
  if (Buffer.byteLength(output, "utf8") <= budget) return output;
  const lines = output.split("\n");
  if (lines.length <= READ_HEAD_LINES + READ_TAIL_LINES) {
    return truncateHard(output, budget);
  }
  const head = lines.slice(0, READ_HEAD_LINES);
  const tail = lines.slice(-READ_TAIL_LINES);
  const omitted = lines.length - READ_HEAD_LINES - READ_TAIL_LINES;
  return (
    head.join("\n") +
    `\n… [${omitted} lines omitted — retrieve full cache if needed] …\n` +
    tail.join("\n")
  );
}

function compressScan(output: string, budget: number): string {
  const lines = output.split("\n");
  if (lines.length === 0) return output;
  const out: string[] = [lines[0]];
  for (const line of lines.slice(1)) {
    if (line.startsWith("  Fix:") && line.length > 120) {
      out.push(line.slice(0, 117) + "…");
    } else {
      out.push(line);
    }
  }
  return truncateHard(out.join("\n"), budget);
}

function compressJson(output: string, budget: number): string {
  try {
    const parsed = JSON.parse(output);
    const compact = JSON.stringify(parsed, null, 0);
    if (Buffer.byteLength(compact, "utf8") <= budget) return compact;
    if (Array.isArray(parsed)) {
      const sample = parsed.slice(0, 20);
      const body = JSON.stringify(sample, null, 2);
      return truncateHard(
        `JSON array len=${parsed.length}, first ${sample.length}:\n${body}`,
        budget
      );
    }
    return truncateHard(compact, budget);
  } catch {
    return compressText(output, budget);
  }
}

function compressText(output: string, budget: number): string {
  return truncateHard(output, budget);
}

function compressLines(output: string, maxLines: number, budget: number): string {
  const lines = output.split("\n");
  if (lines.length <= maxLines) return truncateHard(output, budget);
  return truncateHard(
    lines.slice(0, maxLines).join("\n") + `\n… +${lines.length - maxLines} more`,
    budget
  );
}

function truncateHard(s: string, budget: number): string {
  if (Buffer.byteLength(s, "utf8") <= budget) return s;
  let end = Math.min(s.length, budget);
  while (end > 0 && Buffer.byteLength(s.slice(0, end), "utf8") > budget) end--;
  return s.slice(0, end) + "\n… [truncated]";
}

function looksLikeJson(s: string): boolean {
  const t = s.trim();
  return (t.startsWith("{") || t.startsWith("[")) && t.length > 2;
}

function dedupeLines(lines: string[]): string[] {
  const out: string[] = [];
  let prev = "";
  for (const l of lines) {
    if (l === prev && l === "…") continue;
    out.push(l);
    prev = l;
  }
  return out;
}
