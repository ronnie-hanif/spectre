import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import type { Finding, ScanResult, Severity } from "@spectre/shared";

// ─── Spectre scan engine ──────────────────────────────────────────────────────
// Pure scanning primitives shared by the CLI (`spectre scan`), the watcher
// daemon, and the MCP server. Semgrep runs the YAML rules; the secret detector
// runs regex + Shannon entropy alongside it.

export const SCANNABLE_EXTENSIONS = new Set([
  ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs",
  ".py", ".go", ".rb", ".php", ".java", ".cs",
  ".env", ".env.local", ".env.development", ".env.production",
  ".json", ".yaml", ".yml", ".toml",
]);

// Files to never scan (generated, vendored, etc.)
const IGNORE_PATTERNS = [
  /node_modules/,
  /\.git/,
  /dist\//,
  /build\//,
  /\.next\//,
  /coverage\//,
  /\.spectre-cache\//,
  /future\//,
  /eval\/fixtures\//,
];

// Entropy threshold for secret detection (Shannon entropy)
export const SECRET_ENTROPY_THRESHOLD = 4.5;

// Known secret patterns (regex + label)
export const SECRET_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: "anthropic_api_key",       pattern: /sk-ant-[a-zA-Z0-9\-_]{40,}/g },
  { label: "openai_api_key",          pattern: /sk-[a-zA-Z0-9]{48}/g },
  { label: "aws_access_key",          pattern: /AKIA[0-9A-Z]{16}/g },
  { label: "aws_secret_key",          pattern: /(?:aws_secret|secret_access_key)["\s:=]+[A-Za-z0-9/+=]{40}/gi },
  { label: "github_token",            pattern: /gh[pousr]_[A-Za-z0-9_]{36,}/g },
  { label: "stripe_secret",           pattern: /sk_live_[a-zA-Z0-9]{24,}/g },
  { label: "stripe_restricted",       pattern: /rk_live_[a-zA-Z0-9]{24,}/g },
  { label: "generic_bearer_token",    pattern: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/g },
  { label: "private_key_pem",         pattern: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/g },
  { label: "jwt_token",               pattern: /eyJ[A-Za-z0-9\-_]+\.eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_.+/=]*/g },
  { label: "slack_token",             pattern: /xox[baprs]-[A-Za-z0-9\-]{10,48}/g },
  { label: "vercel_token",            pattern: /vercel_[a-zA-Z0-9]{24,}/gi },
  { label: "database_url_with_creds", pattern: /(?:postgresql|mysql|mongodb):\/\/[^:]+:[^@]+@/g },
];

export interface SecretFinding {
  file: string;
  line: number;
  match: string;         // redacted — e.g. "sk-ant-***...***"
  type: string;          // "anthropic_api_key" | "aws_access_key" | ...
  entropy: number;
  fix: string;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Resolve the bundled Semgrep rules directory (…/packages/scanner/rules). */
export function defaultRulesDir(): string {
  return process.env.SPECTRE_RULES_PATH ?? path.resolve(__dirname, "..", "rules");
}

/** Expand a scan target (file or directory) into scannable files. */
export function collectScannableFiles(target: string): string[] {
  const resolved = path.resolve(target);
  if (!fs.existsSync(resolved)) return [];

  const stat = fs.statSync(resolved);
  if (stat.isFile()) return isScannableExtension(resolved) ? [resolved] : [];
  if (stat.isDirectory()) return walkDir(resolved);
  return [];
}

/** Return git-staged files for a repo (used by the pre-commit hook). */
export function getStagedFiles(projectDir: string): string[] {
  const result = spawnSync("git", ["-C", projectDir, "diff", "--cached", "--name-only"], {
    encoding: "utf-8",
  });
  if (result.status !== 0) return [];
  return result.stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((f) => path.join(projectDir, f))
    .filter((f) => fs.existsSync(f) && isScannableExtension(f));
}

/** Scan one file with Semgrep rules + secret detection. */
export function scanFile(filePath: string, rulesDir: string = defaultRulesDir()): ScanResult {
  const start = Date.now();
  const resolved = path.resolve(filePath);

  const findings: Finding[] = [
    ...runSemgrep(resolved, rulesDir),
    ...detectSecretsInFile(resolved),
  ];

  return {
    file: resolved,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - start,
    findings: dedupeFindings(findings),
  };
}

// A secret caught by both a Semgrep rule and the regex detector is one
// finding — keep the regex one (it carries the concrete remediation).
function dedupeFindings(findings: Finding[]): Finding[] {
  const secretLines = new Set(
    findings.filter((f) => f.rule.startsWith("secret.")).map((f) => f.line)
  );
  return findings.filter(
    (f) => !(f.rule.startsWith("spectre.hardcoded-") && secretLines.has(f.line))
  );
}

// Semgrep prefixes check_id with the config path when scanning against a
// rules directory ("packages.scanner.rules.spectre.xss-innerhtml"). Strip it
// so rule IDs stay stable (and .spectrerules suppression can match them).
function normalizeCheckId(checkId: string): string {
  if (!checkId) return checkId;
  if (checkId.startsWith("spectre.")) return checkId;
  const idx = checkId.indexOf(".spectre.");
  return idx === -1 ? checkId : checkId.slice(idx + 1);
}

/** Scan many files, preserving per-file results. */
export function scanFiles(files: string[], rulesDir?: string): ScanResult[] {
  return files.map((f) => scanFile(f, rulesDir));
}

// ─── Semgrep runner ───────────────────────────────────────────────────────────

function runSemgrep(filePath: string, rulesDir: string): Finding[] {
  if (!fs.existsSync(filePath)) return [];

  const result = spawnSync("semgrep", [
    "--config", rulesDir,
    "--json",
    "--quiet",
    "--no-git-ignore",
    filePath,
  ], { encoding: "utf-8", timeout: 30_000 });

  if (result.error || !result.stdout) return [];

  let parsed: any;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    return [];
  }

  return (parsed.results ?? []).map((r: any): Finding => ({
    id: crypto.randomBytes(4).toString("hex"),
    file: filePath,
    line: r.start?.line ?? 0,
    column: r.start?.col ?? 0,
    rule: normalizeCheckId(r.check_id),
    severity: mapSemgrepSeverity(r.extra?.severity),
    title: r.extra?.message?.trim() ?? r.check_id,
    description: buildDescription(r),
    fix: r.extra?.metadata?.fix ?? "Review and remediate manually",
    fixPrompt: buildFixPrompt(r, filePath),
    cwe: r.extra?.metadata?.cwe,
    owasp: r.extra?.metadata?.owasp,
  }));
}

// ─── Secret detector ──────────────────────────────────────────────────────────

function detectSecretsInFile(filePath: string): Finding[] {
  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf-8");
  } catch {
    return [];
  }
  return detectSecretsInContent(content, filePath).map((s) => secretToFinding(s, filePath));
}

export function detectSecretsInContent(content: string, filePath: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = content.split("\n");

  lines.forEach((line, idx) => {
    // Regex patterns — must reset lastIndex: patterns carry /g
    for (const { label, pattern } of SECRET_PATTERNS) {
      pattern.lastIndex = 0;
      for (const match of line.matchAll(pattern)) {
        findings.push({
          file: filePath,
          line: idx + 1,
          match: redact(match[0]),
          type: label,
          entropy: shannonEntropy(match[0]),
          fix: `Move to process.env.${label.toUpperCase()} and add to .gitignore`,
        });
      }
    }

    // Entropy-based detection for unrecognized high-entropy strings
    // Targets: assignment patterns like `const key = "..."` or `API_KEY=...`
    const assignmentPattern = /(?:key|token|secret|password|credential|auth)["\s:=]+["']([A-Za-z0-9+/=\-_]{20,})["']/gi;
    for (const match of line.matchAll(assignmentPattern)) {
      const value = match[1];
      const entropy = shannonEntropy(value);
      if (entropy > SECRET_ENTROPY_THRESHOLD) {
        // Skip if already caught by pattern matching on this line
        const alreadyFound = findings.some((f) => f.line === idx + 1);
        if (!alreadyFound) {
          findings.push({
            file: filePath,
            line: idx + 1,
            match: redact(value),
            type: "high_entropy_string",
            entropy,
            fix: "Move to an environment variable",
          });
        }
      }
    }
  });

  return findings;
}

function secretToFinding(s: SecretFinding, filePath: string): Finding {
  const label = s.type.replace(/_/g, " ");
  return {
    id: crypto.randomBytes(4).toString("hex"),
    file: filePath,
    line: s.line,
    column: 0,
    rule: `secret.${s.type}`,
    severity: "critical",
    title: `Secret detected: ${label}`,
    description:
      `A ${label} was found hardcoded in this file. ` +
      `If this is committed, it will be permanently visible in your git history — ` +
      `even if you delete it later. Rotate this credential immediately.`,
    fix: s.fix,
    fixPrompt: `Move the hardcoded ${label} on line ${s.line} to process.env and add it to .gitignore`,
    cwe: "CWE-798",
    owasp: "A07:2021 Identification and Authentication Failures",
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function shannonEntropy(str: string): number {
  const freq: Record<string, number> = {};
  for (const ch of str) freq[ch] = (freq[ch] ?? 0) + 1;
  return Object.values(freq).reduce((entropy, count) => {
    const p = count / str.length;
    return entropy - p * Math.log2(p);
  }, 0);
}

export function redact(secret: string): string {
  if (secret.length <= 8) return "***";
  return secret.slice(0, 4) + "*".repeat(Math.min(secret.length - 8, 20)) + secret.slice(-4);
}

function mapSemgrepSeverity(s?: string): Severity {
  if (s === "ERROR") return "critical";
  if (s === "WARNING") return "warning";
  return "info";
}

function buildDescription(r: any): string {
  const msg = r.extra?.message ?? "";
  const impact = r.extra?.metadata?.impact ?? "";
  return [msg, impact].filter(Boolean).join(" — ");
}

function buildFixPrompt(r: any, filePath: string): string {
  const shortPath = path.basename(filePath);
  const line = r.start?.line ?? "?";
  const rule = r.check_id ?? "issue";
  return `Fix the ${rule} security issue on line ${line} of ${shortPath}`;
}

function isScannableExtension(filePath: string): boolean {
  return SCANNABLE_EXTENSIONS.has(path.extname(filePath));
}

/** True for generated/vendored/test-fixture paths never worth scanning. */
export function shouldIgnorePath(filePath: string): boolean {
  return IGNORE_PATTERNS.some((p) => p.test(filePath));
}

function walkDir(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (IGNORE_PATTERNS.some((p) => p.test(fullPath))) continue;
    if (entry.isDirectory()) results.push(...walkDir(fullPath));
    else if (isScannableExtension(entry.name)) results.push(fullPath);
  }
  return results;
}
