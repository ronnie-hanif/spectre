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
}

// ─── Default rules (safe baseline) ───────────────────────────────────────────

export const DEFAULT_RULES: SpectreRules = {
  version: 1,
  blockOn: "critical",
  bannedPackages: [],
  requiredPackages: [],
  suppressRules: [],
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
        this.rules = { ...DEFAULT_RULES, ...parsed };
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

  // ── Generate a default .spectrerules file for a project ───────────────────

  static generateDefault(framework?: string): string {
    const extras = framework === "express"
      ? `\nrequiredPackages:\n  - helmet\n  - bcrypt\n  - express-rate-limit\n`
      : framework === "next"
      ? `\nrequiredPackages:\n  - bcrypt\n`
      : "";

    return `# .spectrerules — Spectre security policy for this project
# Committed to git so the whole team shares the same rules.
# https://github.com/vercel-it/spectre/docs/rules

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
`;
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private severityGte(a: Severity, b: Severity): boolean {
    const order: Record<Severity, number> = {
      critical: 3, warning: 2, info: 1,
    };
    return order[a] >= order[b];
  }
}

/** Load a project's rules and apply them to findings in one call. */
export function applyProjectRules(
  projectDir: string,
  findings: Finding[]
): { active: Finding[]; suppressed: Finding[]; blocked: boolean } {
  const loader = new SpectreRulesLoader(projectDir);
  loader.load();
  return loader.applyToFindings(findings);
}
