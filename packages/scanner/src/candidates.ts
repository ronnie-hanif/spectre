import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import type { HauntCandidate, Severity } from "@spectre-agent/shared";
import {
  collectScannableFiles,
  scanTarget,
  defaultRulesDir,
  SECRET_PATTERNS,
} from "./scan";

// ─── Haunt candidate generation (HAUNT.md §7.1) ─────────────────────────────
// Deterministic and model-free: scanner findings at any severity, plus
// sink-pattern locations the rules watch even when no rule fired. Candidates
// are deduped by (file, line, trigger) and carry a REDACTED content window —
// credential values never leave this module unmasked.

export const SINK_PATTERNS: Array<{ category: string; title: string; pattern: RegExp }> = [
  { category: "sql-string-build", title: "SQL built by string concatenation/interpolation", pattern: /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b[^;\n]*(\$\{|["']\s*\+)/i },
  { category: "innerhtml-sink", title: "Assignment to innerHTML", pattern: /\.innerHTML\s*\+?=/ },
  { category: "code-exec", title: "Dynamic code execution (eval / new Function)", pattern: /\beval\s*\(|new\s+Function\s*\(/ },
  { category: "shell-exec", title: "Shell command execution", pattern: /\b(exec|execSync|spawn|spawnSync|execFile)\s*\(/ },
  { category: "auth-handling", title: "Auth/session handling code", pattern: /\b(createSession|verifyToken|jwt\.(sign|verify)|bcrypt\.(hash|compare)|setCookie|session\.(create|destroy))\b/ },
  { category: "file-upload", title: "File upload / write from request data", pattern: /\b(formData|multipart|createWriteStream)\b/ },
  { category: "outbound-url", title: "Outbound request to a variable URL (SSRF surface)", pattern: /\b(fetch|axios\.(get|post|put|delete)|got|request)\s*\(\s*[a-zA-Z_$][\w.]*\s*[,)]/ },
];

/** Test/fixture paths rank after production code in the Haunt queue. */
export function isTestPath(file: string): boolean {
  const f = file.replace(/\\/g, "/");
  return (
    /(^|\/)__tests__(\/|$)/.test(f) ||
    /(^|\/)fixtures?(\/|$)/.test(f) ||
    /\.(test|spec)\.[tj]sx?$/.test(f) ||
    /(^|\/)tests?\//.test(f)
  );
}
function testRank(file: string): number {
  return isTestPath(file) ? 1 : 0;
}

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
const WINDOW_RADIUS = 5;

export function redactSecretsInText(text: string): string {
  let out = text;
  for (const { label, pattern } of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    out = out.replace(pattern, `[REDACTED:${label}]`);
  }
  return out;
}

function candidateId(file: string, line: number, trigger: string): string {
  return "hc_" + crypto.createHash("sha256").update(`${file}:${line}:${trigger}`).digest("hex").slice(0, 12);
}

function contentWindow(lines: string[], line: number): string {
  const start = Math.max(0, line - 1 - WINDOW_RADIUS);
  const end = Math.min(lines.length, line + WINDOW_RADIUS);
  return redactSecretsInText(lines.slice(start, end).join("\n"));
}

export interface CollectCandidatesOptions {
  maxCandidates?: number;
  rulesDir?: string;
  /** Set false to skip the Semgrep-backed scan (sink patterns only). Used by tests. */
  includeFindings?: boolean;
  /** Restrict to these project-relative files (Haunt --diff mode). */
  onlyFiles?: string[];
}

export interface CollectCandidatesResult {
  candidates: HauntCandidate[];
  truncated: boolean;
  filesScanned: number;
}

export function collectCandidates(
  target: string,
  opts: CollectCandidatesOptions = {}
): CollectCandidatesResult {
  const root = path.resolve(target);
  const max = opts.maxCandidates ?? 200;
  let files = collectScannableFiles(root);
  if (opts.onlyFiles) {
    const wanted = new Set(opts.onlyFiles.map((f) => f.replace(/\\/g, "/")));
    files = files.filter((abs) =>
      wanted.has((path.relative(root, abs) || path.basename(abs)).replace(/\\/g, "/"))
    );
  }
  const byKey = new Map<string, HauntCandidate>();

  const add = (c: HauntCandidate) => {
    const key = `${c.file}:${c.line}:${c.trigger}`;
    if (!byKey.has(key)) byKey.set(key, c);
  };

  // One Semgrep run over the whole target (scanTarget), grouped by file.
  const findingsByFile = new Map<string, Array<{ line: number; rule: string; severity: Severity; title: string }>>();
  if (opts.includeFindings !== false) {
    for (const f of scanTarget(root, opts.rulesDir ?? defaultRulesDir())) {
      const arr = findingsByFile.get(f.file) ?? [];
      arr.push(f);
      findingsByFile.set(f.file, arr);
    }
  }

  for (const absFile of files) {
    const rel = path.relative(root, absFile) || path.basename(absFile);
    let content = "";
    try {
      content = fs.readFileSync(absFile, "utf-8");
    } catch {
      continue;
    }
    const lines = content.split("\n");

    for (const f of findingsByFile.get(absFile) ?? []) {
      add({
        id: candidateId(rel, f.line, f.rule),
        file: rel,
        line: f.line,
        source: "scanner-finding",
        trigger: f.rule,
        severity: f.severity,
        title: f.title,
        window: contentWindow(lines, f.line),
        status: "queued",
      });
    }

    lines.forEach((lineText, idx) => {
      for (const sink of SINK_PATTERNS) {
        if (sink.pattern.test(lineText)) {
          add({
            id: candidateId(rel, idx + 1, sink.category),
            file: rel,
            line: idx + 1,
            source: "sink-pattern",
            trigger: sink.category,
            severity: "info",
            title: sink.title,
            window: contentWindow(lines, idx + 1),
            status: "queued",
          });
        }
      }
    });
  }

  const sorted = [...byKey.values()].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      // Production code before test files within a severity: the dogfood
      // run (Dec 23, 2026) spent its whole first page of budget dismissing
      // test fixtures while real code waited behind the candidate cap.
      testRank(a.file) - testRank(b.file) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line
  );
  return {
    candidates: sorted.slice(0, max),
    truncated: sorted.length > max,
    filesScanned: files.length,
  };
}
