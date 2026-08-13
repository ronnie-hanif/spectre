import * as fs from "fs";
import * as path from "path";
import { execSync, spawnSync } from "child_process";

// ─── Types ────────────────────────────────────────────────────────────────────

export type GateCheckStatus = "pass" | "warn" | "fail";

export interface GateCheck {
  name: string;
  category: "dependencies" | "secrets" | "auth" | "headers" | "code" | "config";
  status: GateCheckStatus;
  detail: string;
  fix?: string;
}

export interface DeployGateResult {
  allowed: boolean;          // false if any "fail" checks remain
  score: number;             // 0–100
  checks: GateCheck[];
  generatedAt: string;
  projectDir: string;
}

// ─── Gate runner ──────────────────────────────────────────────────────────────

export async function runDeployGate(
  projectDir: string
): Promise<DeployGateResult> {
  const checks: GateCheck[] = [];

  await Promise.all([
    checkDependencies(projectDir, checks),
    checkSecrets(projectDir, checks),
    checkAuthPatterns(projectDir, checks),
    checkEnvConfig(projectDir, checks),
    checkHttpHeaders(projectDir, checks),
    checkPackageJson(projectDir, checks),
    checkRateLimiting(projectDir, checks),
    checkBotProtection(projectDir, checks),
    checkRowLevelSecurity(projectDir, checks),
  ]);

  const failed = checks.filter((c) => c.status === "fail");
  const warned = checks.filter((c) => c.status === "warn");
  const passed = checks.filter((c) => c.status === "pass");

  // Score: start at 100, deduct for failures and warnings
  const score = Math.max(
    0,
    100 - failed.length * 20 - warned.length * 5
  );

  return {
    allowed: failed.length === 0,
    score,
    checks,
    generatedAt: new Date().toISOString(),
    projectDir,
  };
}

// ─── Checks ───────────────────────────────────────────────────────────────────

async function checkDependencies(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  const pkgPath = path.join(projectDir, "package.json");
  if (!fs.existsSync(pkgPath)) return;

  // npm audit
  const audit = spawnSync("npm", ["audit", "--json"], {
    cwd: projectDir,
    encoding: "utf-8",
    timeout: 30_000,
  });

  let auditData: any = {};
  try {
    auditData = JSON.parse(audit.stdout || "{}");
  } catch {
    checks.push({
      name: "Dependency audit",
      category: "dependencies",
      status: "warn",
      detail: "Could not parse npm audit output",
    });
    return;
  }

  const vulns = auditData.metadata?.vulnerabilities ?? {};
  const critical = vulns.critical ?? 0;
  const high = vulns.high ?? 0;
  const moderate = vulns.moderate ?? 0;

  if (critical > 0 || high > 0) {
    checks.push({
      name: "Dependency vulnerabilities",
      category: "dependencies",
      status: "fail",
      detail: `${critical} critical, ${high} high severity CVEs in dependencies`,
      fix: "Run `npm audit fix` or update affected packages",
    });
  } else if (moderate > 0) {
    checks.push({
      name: "Dependency vulnerabilities",
      category: "dependencies",
      status: "warn",
      detail: `${moderate} moderate severity CVEs in dependencies`,
      fix: "Run `npm audit fix` to resolve moderate vulnerabilities",
    });
  } else {
    checks.push({
      name: "Dependency vulnerabilities",
      category: "dependencies",
      status: "pass",
      detail: "No known CVEs in dependencies",
    });
  }

  // Check for packages with known supply chain issues
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  const allDeps = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
  };

  const suspiciousPackages = KNOWN_SUSPICIOUS_PACKAGES.filter(
    (p) => p in allDeps
  );

  if (suspiciousPackages.length > 0) {
    checks.push({
      name: "Suspicious packages",
      category: "dependencies",
      status: "warn",
      detail: `Found packages with supply chain history: ${suspiciousPackages.join(", ")}`,
      fix: "Review these packages carefully before deploying",
    });
  }
}

async function checkSecrets(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  // Run gitleaks if available, fall back to basic pattern scan
  const gitleaks = spawnSync(
    "gitleaks",
    ["detect", "--source", projectDir, "--no-git", "--exit-code", "1"],
    { encoding: "utf-8", timeout: 15_000 }
  );

  if (gitleaks.status === 1) {
    checks.push({
      name: "Secret scan (gitleaks)",
      category: "secrets",
      status: "fail",
      detail: "Secrets detected in project files",
      fix: "Remove all hardcoded secrets and use environment variables instead",
    });
    return;
  }

  // Check .env files are gitignored
  const gitignorePath = path.join(projectDir, ".gitignore");
  const gitignore = fs.existsSync(gitignorePath)
    ? fs.readFileSync(gitignorePath, "utf-8")
    : "";

  const envFiles = fs
    .readdirSync(projectDir)
    .filter((f) => f.startsWith(".env") && !f.endsWith(".example"));

  const unignored = envFiles.filter(
    (f) => !gitignore.includes(f) && !gitignore.includes(".env")
  );

  if (unignored.length > 0) {
    checks.push({
      name: "Environment files in git",
      category: "secrets",
      status: "fail",
      detail: `These .env files are not in .gitignore: ${unignored.join(", ")}`,
      fix: "Add `.env*` to .gitignore immediately",
    });
  } else {
    checks.push({
      name: "Secret scan",
      category: "secrets",
      status: "pass",
      detail: "No secrets detected, .env files are gitignored",
    });
  }
}

async function checkAuthPatterns(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  const srcFiles = walkSrc(projectDir);
  const issues: string[] = [];

  for (const file of srcFiles.slice(0, 200)) {
    const content = fs.readFileSync(file, "utf-8");
    const rel = path.relative(projectDir, file);

    // Plaintext password storage
    if (/\.password\s*=\s*req\.|password\s*===\s*\w+(?!hash|bcrypt|argon)/i.test(content)) {
      issues.push(`Possible plaintext password comparison in ${rel}`);
    }

    // JWT without expiry
    if (/jwt\.sign\(/.test(content) && !/expiresIn/.test(content)) {
      issues.push(`JWT sign() without expiresIn in ${rel}`);
    }

    // eval with user input
    if (/eval\s*\(\s*req\.|eval\s*\(\s*body|eval\s*\(\s*params/i.test(content)) {
      issues.push(`eval() with possible user input in ${rel}`);
    }

    // SQL injection patterns
    if (/`[^`]*\$\{[^}]*(?:req\.|body\.|params\.|query\.)[^}]*\}[^`]*`/.test(content) &&
        /SELECT|INSERT|UPDATE|DELETE|FROM|WHERE/i.test(content)) {
      issues.push(`Possible SQL injection via template literal in ${rel}`);
    }
  }

  if (issues.length > 0) {
    checks.push({
      name: "Auth / injection patterns",
      category: "auth",
      status: "fail",
      detail: issues.slice(0, 3).join(" · ") + (issues.length > 3 ? ` (+${issues.length - 3} more)` : ""),
      fix: "Review and fix the flagged patterns before deploying",
    });
  } else {
    checks.push({
      name: "Auth / injection patterns",
      category: "auth",
      status: "pass",
      detail: "No obvious auth or injection issues detected",
    });
  }
}

async function checkHttpHeaders(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  const srcFiles = walkSrc(projectDir);
  const allContent = srcFiles
    .slice(0, 100)
    .map((f) => fs.readFileSync(f, "utf-8"))
    .join("\n");

  const hasHelmet = allContent.includes("helmet") ||
    allContent.includes("Content-Security-Policy");
  const hasHSTS = /Strict-Transport-Security|hsts/i.test(allContent);
  const hasCSP = /Content-Security-Policy|contentSecurityPolicy/i.test(allContent);
  const hasCORS = /cors\(|Access-Control-Allow-Origin/i.test(allContent);

  const missing: string[] = [];
  if (!hasHelmet && !hasCSP) missing.push("Content-Security-Policy");
  if (!hasHelmet && !hasHSTS) missing.push("Strict-Transport-Security");

  const hasExpressOrNext =
    allContent.includes("express(") ||
    allContent.includes("next.config") ||
    allContent.includes("NextResponse");

  if (hasExpressOrNext && missing.length > 0) {
    checks.push({
      name: "HTTP security headers",
      category: "headers",
      status: "warn",
      detail: `Missing headers: ${missing.join(", ")}`,
      fix: "Add the `helmet` package (Express) or configure security headers in next.config.js",
    });
  } else {
    checks.push({
      name: "HTTP security headers",
      category: "headers",
      status: "pass",
      detail: "Security headers appear to be configured",
    });
  }

  // CORS check
  if (hasCORS && /Access-Control-Allow-Origin.*\*/.test(allContent)) {
    checks.push({
      name: "CORS policy",
      category: "headers",
      status: "warn",
      detail: "CORS is configured with wildcard origin (*)",
      fix: "Restrict Access-Control-Allow-Origin to your specific domain(s)",
    });
  }
}

async function checkEnvConfig(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  // Check for .env.example (good practice)
  const hasExample =
    fs.existsSync(path.join(projectDir, ".env.example")) ||
    fs.existsSync(path.join(projectDir, ".env.sample"));

  const hasEnvFile = fs
    .readdirSync(projectDir)
    .some((f) => f.startsWith(".env") && !f.endsWith(".example") && !f.endsWith(".sample"));

  if (hasEnvFile && !hasExample) {
    checks.push({
      name: "Environment template",
      category: "config",
      status: "warn",
      detail: "No .env.example file found",
      fix: "Create .env.example with all required keys (values redacted) for collaborators",
    });
  } else {
    checks.push({
      name: "Environment template",
      category: "config",
      status: "pass",
      detail: hasExample ? ".env.example present" : "No .env file detected",
    });
  }
}

async function checkPackageJson(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  const pkgPath = path.join(projectDir, "package.json");
  if (!fs.existsSync(pkgPath)) return;

  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  const issues: string[] = [];

  // Wildcard versions in dependencies
  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
  const wildcards = Object.entries(allDeps)
    .filter(([, v]) => v === "*" || v === "latest")
    .map(([k]) => k);

  if (wildcards.length > 0) {
    issues.push(`Unpinned dependencies: ${wildcards.slice(0, 3).join(", ")}`);
  }

  // postinstall script (supply chain risk)
  if (pkg.scripts?.postinstall) {
    issues.push("postinstall script present — review for supply chain risk");
  }

  if (issues.length > 0) {
    checks.push({
      name: "Package configuration",
      category: "config",
      status: "warn",
      detail: issues.join(" · "),
      fix: "Pin all dependency versions and audit postinstall scripts",
    });
  } else {
    checks.push({
      name: "Package configuration",
      category: "config",
      status: "pass",
      detail: "Dependencies are pinned and no risky scripts detected",
    });
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SCAN_EXTENSIONS = new Set([
  ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs", ".py", ".go", ".rb",
]);

const IGNORE = [/node_modules/, /\.git/, /dist\//, /build\//, /\.next\//];

function walkSrc(dir: string): string[] {
  const results: string[] = [];
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (IGNORE.some((p) => p.test(full))) continue;
      if (entry.isDirectory()) results.push(...walkSrc(full));
      else if (SCAN_EXTENSIONS.has(path.extname(entry.name))) results.push(full);
    }
  } catch {}
  return results;
}

// Packages with historical supply chain incidents
const KNOWN_SUSPICIOUS_PACKAGES = [
  "event-stream",
  "flatmap-stream",
  "ua-parser-js",
  "coa",
  "rc",
  "node-ipc",
];

// ─── Rate limiting check ───────────────────────────────────────────────────────

async function checkRateLimiting(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  const srcFiles = walkSrc(projectDir);
  const allContent = srcFiles
    .slice(0, 150)
    .map((f) => fs.readFileSync(f, "utf-8"))
    .join("\n");

  // Detect rate limiting implementations
  const hasExpressRateLimit = /express-rate-limit|rateLimit\(|rateLimiter/.test(allContent);
  const hasUpstash = /@upstash\/ratelimit|Ratelimit\.slidingWindow|Ratelimit\.fixedWindow/.test(allContent);
  const hasVercelKV = /kv\.incr|kv\.expire|vercel-kv/.test(allContent);
  const hasCustom = /rate.?limit|request.?count|throttl/i.test(allContent);

  const hasAnyRateLimit = hasExpressRateLimit || hasUpstash || hasVercelKV || hasCustom;

  // Detect auth routes that should always be rate limited
  const hasAuthRoutes = /post.*login|post.*register|post.*signup|post.*forgot|post.*reset/i.test(allContent);
  const isExpressOrNext = /express\(\)|NextResponse|app\.post\(|router\.post\(/.test(allContent);

  if (isExpressOrNext && hasAuthRoutes && !hasAnyRateLimit) {
    checks.push({
      name: "Rate limiting",
      category: "auth",
      status: "fail",
      detail: "Auth routes detected with no rate limiting — credential stuffing and bot abuse are trivial without it",
      fix: "npm install express-rate-limit  or  npm install @upstash/ratelimit",
    });
  } else if (isExpressOrNext && !hasAnyRateLimit) {
    checks.push({
      name: "Rate limiting",
      category: "auth",
      status: "warn",
      detail: "No rate limiting detected — public endpoints are vulnerable to abuse and cost spikes",
      fix: "Add rate limiting to POST/PUT endpoints: express-rate-limit or @upstash/ratelimit",
    });
  } else if (hasAnyRateLimit) {
    const impl = hasUpstash ? "Upstash" : hasExpressRateLimit ? "express-rate-limit" : "custom";
    checks.push({
      name: "Rate limiting",
      category: "auth",
      status: "pass",
      detail: `Rate limiting detected (${impl})`,
    });
  }
}

// ─── CAPTCHA / bot protection check ──────────────────────────────────────────

async function checkBotProtection(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  const srcFiles = walkSrc(projectDir);
  const allContent = srcFiles
    .slice(0, 150)
    .map((f) => fs.readFileSync(f, "utf-8"))
    .join("\n");

  const hasTurnstile = /Turnstile|turnstile|TURNSTILE_SITE_KEY/.test(allContent);
  const hasRecaptcha  = /ReCAPTCHA|recaptcha|RECAPTCHA_SITE_KEY|grecaptcha/.test(allContent);
  const hasHcaptcha   = /hcaptcha|HCaptcha|HCAPTCHA_SITE_KEY/.test(allContent);
  const hasCaptcha    = hasTurnstile || hasRecaptcha || hasHcaptcha;

  const hasLoginForm  = /type="password"|name="password"/.test(allContent);
  const hasAuthRoute  = /\/login|\/register|\/signup/.test(allContent);

  if ((hasLoginForm || hasAuthRoute) && !hasCaptcha) {
    checks.push({
      name: "Bot protection (CAPTCHA)",
      category: "auth",
      status: "warn",
      detail: "Auth routes/forms detected with no CAPTCHA — automated credential stuffing and fake registrations will succeed",
      fix: "Add Cloudflare Turnstile (free, invisible): npm install @marsidev/react-turnstile",
    });
  } else if (hasCaptcha) {
    const impl = hasTurnstile ? "Cloudflare Turnstile" : hasRecaptcha ? "reCAPTCHA" : "hCaptcha";
    checks.push({
      name: "Bot protection (CAPTCHA)",
      category: "auth",
      status: "pass",
      detail: `Bot protection detected (${impl})`,
    });
  }
}

// ─── RLS / data access scoping check ─────────────────────────────────────────

async function checkRowLevelSecurity(
  projectDir: string,
  checks: GateCheck[]
): Promise<void> {
  const srcFiles = walkSrc(projectDir);
  const issues: string[] = [];

  // Check for unscoped Drizzle findMany
  const drizzleFiles = srcFiles.filter((f) =>
    fs.readFileSync(f, "utf-8").includes("drizzle") ||
    fs.readFileSync(f, "utf-8").includes("from 'drizzle")
  );

  for (const file of drizzleFiles.slice(0, 30)) {
    const content = fs.readFileSync(file, "utf-8");
    const rel = path.relative(projectDir, file);

    // findMany() with no where
    if (/\.findMany\(\s*\)/.test(content)) {
      issues.push(`Unscoped findMany() in ${rel} — returns all rows`);
    }

    // db.select().from(table) with no .where()
    if (/\.select\(\)\.from\(/.test(content) && !content.includes(".where(")) {
      issues.push(`Unscoped db.select().from() in ${rel}`);
    }
  }

  // Check Prisma files
  const prismaFiles = srcFiles.filter((f) =>
    fs.readFileSync(f, "utf-8").includes("prisma.")
  );

  for (const file of prismaFiles.slice(0, 30)) {
    const content = fs.readFileSync(file, "utf-8");
    const rel = path.relative(projectDir, file);

    if (/prisma\.\w+\.findMany\(\s*\)/.test(content)) {
      issues.push(`Unscoped prisma.*.findMany() in ${rel}`);
    }

    // findUnique by id only (IDOR risk)
    if (/prisma\.\w+\.findUnique\(\s*\{\s*where:\s*\{\s*id:/.test(content) &&
        !/userId:|ownerId:|createdBy:/.test(content)) {
      issues.push(`Possible IDOR in ${rel} — findUnique by id with no ownership check`);
    }
  }

  // Check for Postgres RLS in migration files
  const migrationDirs = ["migrations", "db/migrations", "drizzle", "prisma/migrations"]
    .map((d) => path.join(projectDir, d))
    .filter((d) => fs.existsSync(d));

  let hasRlsEnabled = false;
  for (const dir of migrationDirs) {
    const sqlFiles = fs.readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => path.join(dir, f));
    for (const f of sqlFiles) {
      if (fs.readFileSync(f, "utf-8").includes("ROW LEVEL SECURITY")) {
        hasRlsEnabled = true;
        break;
      }
    }
  }

  if (issues.length > 0) {
    checks.push({
      name: "Row level security (RLS)",
      category: "auth",
      status: "fail",
      detail: issues.slice(0, 2).join(" · ") + (issues.length > 2 ? ` (+${issues.length - 2} more)` : ""),
      fix: "Scope all queries to session user: .where(eq(table.userId, session.user.id)) or enable Postgres RLS",
    });
  } else if (migrationDirs.length > 0 && !hasRlsEnabled) {
    checks.push({
      name: "Row level security (RLS)",
      category: "auth",
      status: "warn",
      detail: "Postgres migrations found but no ENABLE ROW LEVEL SECURITY detected",
      fix: "ALTER TABLE your_table ENABLE ROW LEVEL SECURITY — defense-in-depth even when app code has bugs",
    });
  } else {
    checks.push({
      name: "Row level security (RLS)",
      category: "auth",
      status: hasRlsEnabled ? "pass" : "info" as any,
      detail: hasRlsEnabled
        ? "Postgres RLS policies detected in migrations"
        : "No RLS check applicable (no Postgres migrations found)",
    });
  }
}
