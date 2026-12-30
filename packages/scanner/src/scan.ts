import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import type { Finding, ScanResult, Severity } from "@spectre-agent/shared";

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
  // Spectre's own state (haunt artifacts, sessions) is tool data, not
  // project code — scanning it made Haunt audit its own previous reports
  // (RSI round 1: the queue ballooned 77 → 200 from old findings.json).
  /\.spectre\//,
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

// Placeholder DB URLs are not leaks: local test dummies like
// postgresql://user:password@localhost:5432/test trip the credentialed-URL
// pattern but never leave the machine. (Dogfood finding, Nexus vitest.config.)
const PLACEHOLDER_DB_URL =
  /(?:postgresql|mysql|mongodb):\/\/[^:]+:(?:password|changeme|change-me|example|dummy|test|secret|xxx|placeholder|root)?[^@]*@(?:localhost|127\.0\.0\.1|0\.0\.0\.0|host\.docker\.internal|example\.)/i;

function isPlaceholderSecret(type: string, rawMatch: string): boolean {
  return type === "database_url_with_creds" && PLACEHOLDER_DB_URL.test(rawMatch);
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
    ...detectSecrets(resolved),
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
export function scanFiles(files: string[], rulesDir: string = defaultRulesDir()): ScanResult[] {
  if (files.length === 0) return [];
  if (files.length === 1) return [scanFile(files[0], rulesDir)];

  // Batched (lean loop 7): ONE Semgrep run for all file targets instead of
  // one spawn per file (~3 s of process startup each). Directory inputs keep
  // the scanFile path (directory scans use the exclude list, not the
  // per-file flag set). Findings are grouped back per file and deduped
  // per file, exactly as scanFile does.
  const start = Date.now();
  const scannedAt = new Date().toISOString();
  const results = new Map<string, ScanResult>();
  const fileTargets: string[] = [];
  for (const f of files) {
    const resolved = path.resolve(f);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      results.set(resolved, scanFile(resolved, rulesDir));
    } else {
      fileTargets.push(resolved);
    }
  }
  if (fileTargets.length > 0) {
    const byFile = new Map<string, Finding[]>(fileTargets.map((f) => [f, []]));
    for (const finding of runSemgrep(fileTargets, rulesDir)) {
      // Semgrep echoes target paths back; realpath both sides so symlinked
      // prefixes (e.g. /tmp on macOS) still group under the requested file.
      let key = finding.file;
      if (!byFile.has(key)) {
        try { key = fs.realpathSync(finding.file); } catch { /* keep as-is */ }
        if (!byFile.has(key)) {
          for (const t of fileTargets) {
            try { if (fs.realpathSync(t) === key) { key = t; break; } } catch { /* ignore */ }
          }
        }
      }
      const arr = byFile.get(key);
      if (arr) arr.push(finding);
    }
    for (const file of fileTargets) {
      results.set(file, {
        file,
        scannedAt,
        durationMs: Date.now() - start,
        findings: dedupeFindings([...(byFile.get(file) ?? []), ...detectSecrets(file)]),
      });
    }
  }
  return files.map((f) => results.get(path.resolve(f))!);
}

/**
 * Scan a file or whole directory in ONE Semgrep run (+ per-file secret
 * detection). Findings carry absolute file paths. This is the fast path for
 * repo-wide collection — scanFile() per file would spawn Semgrep per file.
 */
export function scanTarget(target: string, rulesDir: string = defaultRulesDir()): Finding[] {
  const resolved = path.resolve(target);
  return dedupeFindings([...runSemgrep(resolved, rulesDir), ...detectSecrets(resolved)]);
}

// ─── Semgrep runner ───────────────────────────────────────────────────────────

// Semgrep's own excludes for directory targets — mirrors IGNORE_PATTERNS so
// vendored/generated code is never scanned (even outside git repos, where
// .gitignore respect doesn't help).
const SEMGREP_EXCLUDES = [
  "node_modules", ".git", "dist", "build", ".next",
  "coverage", ".spectre-cache", ".spectre", "future", "eval/fixtures",
];

/** Fail-closed Semgrep errors — callers must not treat these as "clean". */
export class SemgrepScanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SemgrepScanError";
  }
}

/** Override binary for tests (`SPECTRE_SEMGREP_BIN`). */
function semgrepBin(): string {
  return process.env.SPECTRE_SEMGREP_BIN?.trim() || "semgrep";
}

/**
 * Run Semgrep. Fail-closed on spawn failure, empty stdout, or JSON parse failure.
 * Clean scans still return a JSON document (possibly `"results":[]`).
 */
export function runSemgrep(target: string | string[], rulesDir: string): Finding[] {
  const targets = (Array.isArray(target) ? target : [target]).filter((t) => fs.existsSync(t));
  if (targets.length === 0) return [];
  const isDir = targets.length === 1 && fs.statSync(targets[0]).isDirectory();

  const args = ["--config", rulesDir, "--json", "--quiet"];
  if (isDir) {
    // One semgrep process walks the directory (fast, parallel internally);
    // explicit excludes + gitignore respect keep vendored code out.
    for (const ex of SEMGREP_EXCLUDES) args.push("--exclude", ex);
  } else {
    args.push("--no-git-ignore");
  }
  // "--" ends option parsing: a target filename starting with "--" (a
  // hostile repo can contain one) must be treated as a path, never as a
  // semgrep flag (RSI round 1 hardening note).
  args.push("--", ...targets);

  const bin = semgrepBin();
  const result = spawnSync(bin, args, {
    encoding: "utf-8",
    timeout: isDir || targets.length > 1 ? 120_000 : 30_000,
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.error) {
    throw new SemgrepScanError(
      `Semgrep spawn failed (${bin}): ${result.error.message}`
    );
  }
  if (!result.stdout || !String(result.stdout).trim()) {
    throw new SemgrepScanError(
      `Semgrep produced empty stdout (bin=${bin}, exit=${result.status ?? "?"})`
    );
  }

  let parsed: any;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new SemgrepScanError(
      `Semgrep stdout is not valid JSON (bin=${bin}, exit=${result.status ?? "?"})`
    );
  }

  return (parsed.results ?? []).map((r: any): Finding => ({
    id: crypto.randomBytes(4).toString("hex"),
    // Trust semgrep's own path over the scan target — they diverge when the
    // target is a directory.
    file: r.path ? path.resolve(r.path) : targets[0],
    line: r.start?.line ?? 0,
    column: r.start?.col ?? 0,
    rule: normalizeCheckId(r.check_id),
    severity: mapSemgrepSeverity(r.extra?.severity),
    title: r.extra?.message?.trim() ?? r.check_id,
    description: buildDescription(r),
    fix: r.extra?.metadata?.fix ?? "Review and remediate manually",
    fixPrompt: buildFixPrompt(r, r.path ?? targets[0]),
    cwe: r.extra?.metadata?.cwe,
    owasp: r.extra?.metadata?.owasp,
  }));
}

/**
 * Scan many files in ONE Semgrep run (+ per-file secret detection).
 * Findings carry absolute file paths. Batch counterpart to scanFiles() —
 * verify uses this so a full check doesn't spawn Semgrep per file.
 */
export function scanMany(files: string[], rulesDir: string = defaultRulesDir()): Finding[] {
  const existing = files.map((f) => path.resolve(f)).filter((f) => fs.existsSync(f));
  if (existing.length === 0) return [];
  return dedupeFindings([
    ...runSemgrep(existing, rulesDir),
    ...existing.flatMap((f) => detectSecrets(f)),
  ]);
}

/** Secret detection: per-file walk (dirs) so ignore patterns apply. */
function detectSecrets(target: string): Finding[] {
  if (!fs.existsSync(target)) return [];
  if (fs.statSync(target).isDirectory()) {
    return collectScannableFiles(target).flatMap((f) => detectSecretsInFile(f));
  }
  return detectSecretsInFile(target);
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
        // Check the full line: the credentialed-URL pattern stops at "@",
        // so the host (the placeholder signal) isn't in the match itself.
        if (isPlaceholderSecret(label, line)) continue;
        // Generic bearer tokens are only worth flagging when the token part
        // is high-entropy — otherwise every `Bearer test-token` assertion in
        // a test file false-positives. (Dogfood finding, Nexus iru client.)
        if (label === "generic_bearer_token") {
          const tokenPart = match[0].replace(/^Bearer\s+/i, "");
          if (shannonEntropy(tokenPart) < SECRET_ENTROPY_THRESHOLD) continue;
        }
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
