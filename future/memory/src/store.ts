import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { Finding } from "../../shared/src/types";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface FindingRecord {
  id: string;
  file: string;
  rule: string;
  severity: Finding["severity"];
  title: string;
  firstSeen: string;
  lastSeen: string;
  status: "active" | "fixed" | "suppressed";
  fixedInSession?: string;
}

export interface SessionContext {
  sessionId: string;
  projectDir: string;
  startedAt: string;
  provider: string;
  model: string;
  summary?: string;    // compacted context from previous session
}

export interface SpectreMemory {
  version: number;
  projectId: string;   // hash of projectDir — stable identifier
  projectDir: string;
  lastUpdated: string;

  // All findings ever seen, with status tracking
  findings: Record<string, FindingRecord>;

  // Security posture over time
  posture: {
    criticalCount: number;
    warningCount: number;
    lastCleanSession?: string;
    fixedTotal: number;
    regressions: number;  // findings that came back after being fixed
  };

  // Compacted context from previous sessions
  // Injected at the start of each new session to prevent cold-start
  compactedContext: string;

  // Known safe patterns for this project
  // The agent learns what's intentional vs. what's a bug
  knownSafePatterns: Array<{
    rule: string;
    file: string;
    reason: string;
    addedAt: string;
  }>;

  // Session history (last 10)
  sessions: Array<{
    id: string;
    startedAt: string;
    endedAt?: string;
    findingsAdded: number;
    findingsFixed: number;
    provider: string;
    model: string;
  }>;
}

// ─── Memory store ─────────────────────────────────────────────────────────────

export class SpectreMemoryStore {
  private memoryPath: string;
  private memory: SpectreMemory;
  private projectDir: string;

  constructor(projectDir: string) {
    this.projectDir = projectDir;
    const projectId = crypto
      .createHash("sha256")
      .update(path.resolve(projectDir))
      .digest("hex")
      .slice(0, 16);

    const memDir = path.join(
      require("os").homedir(),
      ".spectre",
      "memory"
    );
    fs.mkdirSync(memDir, { recursive: true });
    this.memoryPath = path.join(memDir, `${projectId}.json`);
    this.memory = this.load(projectId);
  }

  // ── Load or initialize ────────────────────────────────────────────────────

  private load(projectId: string): SpectreMemory {
    if (fs.existsSync(this.memoryPath)) {
      try {
        return JSON.parse(fs.readFileSync(this.memoryPath, "utf-8"));
      } catch {
        // Corrupt memory — start fresh
      }
    }

    return {
      version: 1,
      projectId,
      projectDir: this.projectDir,
      lastUpdated: new Date().toISOString(),
      findings: {},
      posture: {
        criticalCount: 0,
        warningCount: 0,
        fixedTotal: 0,
        regressions: 0,
      },
      compactedContext: "",
      knownSafePatterns: [],
      sessions: [],
    };
  }

  save(): void {
    this.memory.lastUpdated = new Date().toISOString();
    fs.writeFileSync(
      this.memoryPath,
      JSON.stringify(this.memory, null, 2)
    );
  }

  // ── Session lifecycle ─────────────────────────────────────────────────────

  startSession(ctx: SessionContext): void {
    this.memory.sessions.unshift({
      id: ctx.sessionId,
      startedAt: ctx.startedAt,
      provider: ctx.provider,
      model: ctx.model,
      findingsAdded: 0,
      findingsFixed: 0,
    });

    // Keep last 10 sessions only
    this.memory.sessions = this.memory.sessions.slice(0, 10);
    this.save();
  }

  endSession(sessionId: string, summary?: string): void {
    const session = this.memory.sessions.find((s) => s.id === sessionId);
    if (session) {
      session.endedAt = new Date().toISOString();
    }

    if (summary) {
      this.compactContext(summary);
    }

    this.save();
  }

  // ── Finding tracking ──────────────────────────────────────────────────────

  updateFindings(
    sessionId: string,
    currentFindings: Finding[]
  ): {
    newFindings: FindingRecord[];
    fixedFindings: FindingRecord[];
    regressions: FindingRecord[];
  } {
    const newFindings: FindingRecord[] = [];
    const fixedFindings: FindingRecord[] = [];
    const regressions: FindingRecord[] = [];
    const now = new Date().toISOString();

    // Mark current active findings
    const currentKeys = new Set(
      currentFindings.map((f) => `${f.file}:${f.rule}:${f.line}`)
    );

    // Check for fixed findings
    for (const [key, record] of Object.entries(this.memory.findings)) {
      if (record.status === "active" && !currentKeys.has(key)) {
        record.status = "fixed";
        record.fixedInSession = sessionId;
        fixedFindings.push(record);
        this.memory.posture.fixedTotal++;
      }
    }

    // Check for new or regressed findings
    for (const f of currentFindings) {
      const key = `${f.file}:${f.rule}:${f.line}`;
      const existing = this.memory.findings[key];

      if (!existing) {
        const record: FindingRecord = {
          id: crypto.randomBytes(4).toString("hex"),
          file: f.file,
          rule: f.rule,
          severity: f.severity,
          title: f.title,
          firstSeen: now,
          lastSeen: now,
          status: "active",
        };
        this.memory.findings[key] = record;
        newFindings.push(record);
      } else {
        existing.lastSeen = now;
        if (existing.status === "fixed") {
          // Regression — was fixed, came back
          existing.status = "active";
          existing.fixedInSession = undefined;
          regressions.push(existing);
          this.memory.posture.regressions++;
        }
      }
    }

    // Update posture counts
    const activeFindings = Object.values(this.memory.findings).filter(
      (f) => f.status === "active"
    );
    this.memory.posture.criticalCount = activeFindings.filter(
      (f) => f.severity === "critical"
    ).length;
    this.memory.posture.warningCount = activeFindings.filter(
      (f) => f.severity === "warning"
    ).length;

    if (activeFindings.length === 0) {
      this.memory.posture.lastCleanSession = sessionId;
    }

    // Update session stats
    const session = this.memory.sessions.find((s) => s.id === sessionId);
    if (session) {
      session.findingsAdded += newFindings.length;
      session.findingsFixed += fixedFindings.length;
    }

    this.save();
    return { newFindings, fixedFindings, regressions };
  }

  // ── Context compaction ────────────────────────────────────────────────────
  // Produces a compact security briefing injected at the start of each session.
  // Prevents cold-start — agent knows the project's history immediately.

  compactContext(sessionSummary?: string): void {
    const active = Object.values(this.memory.findings).filter(
      (f) => f.status === "active"
    );
    const crit = active.filter((f) => f.severity === "critical");
    const warn = active.filter((f) => f.severity === "warning");

    const lines: string[] = [
      `# Spectre security context — ${path.basename(this.projectDir)}`,
      `Updated: ${new Date().toLocaleDateString()}`,
      "",
    ];

    if (crit.length > 0) {
      lines.push(`## Active critical findings (${crit.length})`);
      for (const f of crit.slice(0, 5)) {
        lines.push(`- ${f.file}: ${f.title} [${f.rule}]`);
      }
      if (crit.length > 5) lines.push(`- ...and ${crit.length - 5} more`);
      lines.push("");
    }

    if (warn.length > 0) {
      lines.push(`## Active warnings (${warn.length})`);
      for (const f of warn.slice(0, 3)) {
        lines.push(`- ${f.file}: ${f.title}`);
      }
      lines.push("");
    }

    lines.push(
      `## Project posture`,
      `- ${this.memory.posture.fixedTotal} findings fixed to date`,
      `- ${this.memory.posture.regressions} regressions`,
      this.memory.posture.lastCleanSession
        ? `- Last clean session: ${this.memory.posture.lastCleanSession}`
        : "- No fully clean session yet",
      ""
    );

    if (sessionSummary) {
      lines.push("## Last session", sessionSummary, "");
    }

    if (this.memory.knownSafePatterns.length > 0) {
      lines.push("## Known safe patterns (do not re-flag)");
      for (const p of this.memory.knownSafePatterns.slice(0, 5)) {
        lines.push(`- ${p.file}: ${p.rule} (${p.reason})`);
      }
    }

    this.memory.compactedContext = lines.join("\n");
    this.save();
  }

  getCompactedContext(): string {
    return this.memory.compactedContext;
  }

  // ── Safe pattern management ───────────────────────────────────────────────

  markAsSafe(rule: string, file: string, reason: string): void {
    this.memory.knownSafePatterns.push({
      rule,
      file,
      reason,
      addedAt: new Date().toISOString(),
    });
    // Also suppress the active finding
    const key = Object.keys(this.memory.findings).find(
      (k) => k.startsWith(file) && this.memory.findings[k].rule === rule
    );
    if (key) {
      this.memory.findings[key].status = "suppressed";
    }
    this.save();
  }

  // ── Read accessors ────────────────────────────────────────────────────────

  getPosture() {
    return this.memory.posture;
  }

  getActiveFindings(): FindingRecord[] {
    return Object.values(this.memory.findings).filter(
      (f) => f.status === "active"
    );
  }

  getSessions() {
    return this.memory.sessions;
  }
}
