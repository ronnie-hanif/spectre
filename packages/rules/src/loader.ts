import * as fs from "fs";
import * as path from "path";
import * as yaml from "js-yaml";
import { Finding, Severity } from "@spectre-agent/shared";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SpectreRules {
  version: number;

  // What severity level blocks a file write (default: critical)
  blockOn: Severity;

  // Packages explicitly banned from this project
  bannedPackages?: string[];

  // Packages that must be present (e.g. "helmet", "bcrypt")
  requiredPackages?: string[];

  // Semgrep rule IDs to suppress entirely for this project
  suppressRules?: string[];

  // Extra Semgrep rule paths to load on top of the defaults
  extraRules?: string[];

  // Secrets: custom patterns to detect beyond the defaults
  secretPatterns?: Array<{
    label: string;
    pattern: string; // regex string
  }>;

  // Auth requirements
  auth?: {
    requireBcrypt?: boolean;       // flag plain hash usage
    requireJwtExpiry?: boolean;    // flag jwt.sign without expiresIn
    requireHttpsOnly?: boolean;    // flag http:// URLs in fetch/axios calls
  };

  // HTTP headers that must be present in server responses
  requiredHeaders?: string[];

  // Paths to exclude from all scanning (gitignore-style globs)
  exclude?: string[];

  // Custom message shown to developer when deploy is blocked
  blockMessage?: string;
}

// ─── Default rules (safe baseline) ───────────────────────────────────────────

export const DEFAULT_RULES: SpectreRules = {
  version: 1,
  blockOn: "critical",
  bannedPackages: [],
  requiredPackages: [],
  suppressRules: [],
  extraRules: [],
  secretPatterns: [],
  auth: {
    requireBcrypt: true,
    requireJwtExpiry: true,
    requireHttpsOnly: false,
  },
  requiredHeaders: ["Content-Security-Policy", "X-Frame-Options"],
  exclude: ["**/node_modules/**", "**/dist/**", "**/.next/**"],
};

// ─── Rules loader ─────────────────────────────────────────────────────────────

export class SpectreRulesLoader {
  private projectDir: string;
  private rules: SpectreRules;

  constructor(projectDir: string) {
    this.projectDir = projectDir;
    this.rules = { ...DEFAULT_RULES };
  }

  load(): SpectreRules {
    const candidates = [
      ".spectrerules",
      ".spectrerules.yml",
      ".spectrerules.yaml",
      "spectre.config.yml",
    ];

    for (const filename of candidates) {
      const filepath = path.join(this.projectDir, filename);
      if (fs.existsSync(filepath)) {
        const raw = fs.readFileSync(filepath, "utf-8");
        const parsed = yaml.load(raw) as Partial<SpectreRules>;
        this.rules = this.merge(DEFAULT_RULES, parsed);
        return this.rules;
      }
    }

    // No rules file — use defaults silently
    return this.rules;
  }

  get(): SpectreRules {
    return this.rules;
  }

  // ── Apply rules to a list of findings ─────────────────────────────────────
  // Returns findings with suppressed rules removed and custom patterns added.

  applyToFindings(findings: Finding[]): {
    active: Finding[];
    suppressed: Finding[];
    blocked: boolean;
  } {
    const suppressed: Finding[] = [];
    const active: Finding[] = [];

    for (const f of findings) {
      if (this.rules.suppressRules?.includes(f.rule)) {
        suppressed.push(f);
      } else {
        active.push(f);
      }
    }

    const blocked = active.some(
      (f) => this.severityGte(f.severity, this.rules.blockOn)
    );

    return { active, suppressed, blocked };
  }

  // ── Validate package.json against banned/required lists ───────────────────

  auditPackages(packageJsonPath: string): {
    bannedFound: string[];
    requiredMissing: string[];
  } {
    if (!fs.existsSync(packageJsonPath)) {
      return { bannedFound: [], requiredMissing: [] };
    }

    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf-8"));
    const all = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ]);

    const bannedFound = (this.rules.bannedPackages ?? []).filter((b) =>
      all.has(b)
    );

    const requiredMissing = (this.rules.requiredPackages ?? []).filter(
      (r) => !all.has(r)
    );

    return { bannedFound, requiredMissing };
  }

  // ── Generate a default .spectrerules file for a project ───────────────────

  static generateDefault(projectDir: string, framework?: string): string {
    const extras = framework === "express"
      ? `\nrequiredPackages:\n  - helmet\n  - bcrypt\n  - express-rate-limit\n`
      : framework === "next"
      ? `\nrequiredPackages:\n  - bcrypt\n`
      : "";

    return `# .spectrerules — Spectre security policy for this project
# Committed to git so the whole team shares the same rules.
# https://github.com/ronnie-hanif/spectre/docs/rules

version: 1

# Severity level that blocks file writes and deploys
# Options: critical | warning | info
blockOn: critical

# Packages banned from this project
bannedPackages: []
#  - lodash       # example: use native alternatives
#  - node-fetch   # example: use built-in fetch

# Packages that must be present (deploy gate will fail without them)
${extras ? "" : "requiredPackages: []\n"}#  - helmet
#  - bcrypt
${extras}# Suppress specific Semgrep rule IDs for this project
suppressRules: []
#  - spectre.jwt-no-expiry   # example: we handle expiry elsewhere

# Auth requirements
auth:
  requireBcrypt: true
  requireJwtExpiry: true
  requireHttpsOnly: false

# HTTP headers that must appear in server responses
requiredHeaders:
  - Content-Security-Policy
  - X-Frame-Options

# Paths excluded from all scanning
exclude:
  - "**/node_modules/**"
  - "**/dist/**"
  - "**/.next/**"
  - "**/coverage/**"

# Message shown when deploy is blocked
blockMessage: |
  Deploy blocked by Spectre security policy.
  Fix the issues above and run \`spectre report\` to verify.
`;
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private merge(
    defaults: SpectreRules,
    overrides: Partial<SpectreRules>
  ): SpectreRules {
    return {
      ...defaults,
      ...overrides,
      auth: { ...defaults.auth, ...(overrides.auth ?? {}) },
      bannedPackages: [
        ...(defaults.bannedPackages ?? []),
        ...(overrides.bannedPackages ?? []),
      ],
      requiredPackages: [
        ...(defaults.requiredPackages ?? []),
        ...(overrides.requiredPackages ?? []),
      ],
      suppressRules: [
        ...(defaults.suppressRules ?? []),
        ...(overrides.suppressRules ?? []),
      ],
      exclude: [
        ...(defaults.exclude ?? []),
        ...(overrides.exclude ?? []),
      ],
    };
  }

  private severityGte(a: Severity, b: Severity): boolean {
    const order: Record<Severity, number> = {
      critical: 3, warning: 2, info: 1,
    };
    return order[a] >= order[b];
  }
}
