import * as fs from "fs";
import * as path from "path";
import type {
  ChatMessage,
  PermissionPreset,
  ProviderId,
} from "@spectre-agent/shared";
import type { HarnessPhase } from "./state";

/**
 * Session persistence + resume (0.3.0, fx-inspired).
 *
 * Completed turns are persisted under <project>/.spectre/sessions/<id>.json
 * (atomic tmp+rename writes). `spectre --continue` resumes the latest
 * session for the project; `spectre --resume <id>` resumes a specific one.
 *
 * Crash semantics: a turn is saved with `interrupted: true` BEFORE the model
 * runs and re-saved with `interrupted: false` when it completes. If the
 * process dies mid-turn, the flag survives — resume surfaces it and NEVER
 * auto-reruns the interrupted turn.
 */

export interface StoredSession {
  version: 1;
  sessionId: string;
  projectDir: string;
  createdAt: string;
  updatedAt: string;
  provider: ProviderId;
  model: string;
  preset: PermissionPreset;
  phase: HarnessPhase;
  activeSkill: string | null;
  workflowId: string;
  messages: ChatMessage[];
  cost: { inputTokens: number; outputTokens: number; usd: number };
  interrupted: boolean;
}

export function sessionsDir(projectDir: string): string {
  return path.join(path.resolve(projectDir), ".spectre", "sessions");
}

export function sessionPath(projectDir: string, sessionId: string): string {
  // sessionId comes from our own run ids or the user's --resume argument;
  // keep it a plain filename either way.
  const safe = sessionId.replace(/[^\w.-]/g, "_");
  return path.join(sessionsDir(projectDir), `${safe}.json`);
}

/** Atomic save: write tmp, rename over the target. */
export function saveSession(projectDir: string, session: StoredSession): void {
  const dir = sessionsDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const target = sessionPath(projectDir, session.sessionId);
  const tmp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(session, null, 2));
  fs.renameSync(tmp, target);
}

export function loadSession(
  projectDir: string,
  sessionId: string
): StoredSession | null {
  try {
    const raw = fs.readFileSync(sessionPath(projectDir, sessionId), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed?.version !== 1 || !Array.isArray(parsed?.messages)) return null;
    return parsed as StoredSession;
  } catch {
    return null;
  }
}

export interface SessionSummary {
  sessionId: string;
  updatedAt: string;
  createdAt: string;
  model: string;
  provider: string;
  phase: string;
  messageCount: number;
  interrupted: boolean;
}

export function listSessions(projectDir: string): SessionSummary[] {
  const dir = sessionsDir(projectDir);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: SessionSummary[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const s = loadSession(projectDir, name.slice(0, -".json".length));
    if (!s) continue; // corrupt files are skipped, never fatal
    out.push({
      sessionId: s.sessionId,
      updatedAt: s.updatedAt,
      createdAt: s.createdAt,
      model: s.model,
      provider: s.provider,
      phase: s.phase,
      messageCount: s.messages.length,
      interrupted: s.interrupted,
    });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function latestSession(projectDir: string): StoredSession | null {
  const [first] = listSessions(projectDir);
  return first ? loadSession(projectDir, first.sessionId) : null;
}
