import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  saveSession,
  loadSession,
  listSessions,
  latestSession,
  sessionsDir,
  type StoredSession,
} from "../harness/session-store";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-sess-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function makeSession(id: string, over: Partial<StoredSession> = {}): StoredSession {
  return {
    version: 1,
    sessionId: id,
    projectDir: dir,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    preset: "balanced",
    phase: "chat",
    activeSkill: "spectre-orchestrator",
    workflowId: "default",
    messages: [{ role: "user", content: "hi" }],
    cost: { inputTokens: 1, outputTokens: 2, usd: 0.001 },
    interrupted: false,
    ...over,
  };
}

describe("session store", () => {
  it("round-trips a session atomically (no tmp files left)", () => {
    saveSession(dir, makeSession("s1"));
    const loaded = loadSession(dir, "s1");
    expect(loaded?.messages).toHaveLength(1);
    expect(loaded?.interrupted).toBe(false);
    const leftovers = fs.readdirSync(sessionsDir(dir)).filter((f) => f.includes(".tmp"));
    expect(leftovers).toHaveLength(0);
  });

  it("latest = most recently updated; interrupted flag survives", () => {
    saveSession(dir, makeSession("old", { updatedAt: "2026-12-20T00:00:00.000Z" }));
    saveSession(dir, makeSession("new", { updatedAt: "2026-12-21T00:00:00.000Z", interrupted: true }));
    expect(latestSession(dir)?.sessionId).toBe("new");
    expect(latestSession(dir)?.interrupted).toBe(true);
    expect(listSessions(dir).map((x) => x.sessionId)).toEqual(["new", "old"]);
  });

  it("corrupt files are skipped, never fatal", () => {
    fs.mkdirSync(sessionsDir(dir), { recursive: true });
    fs.writeFileSync(path.join(sessionsDir(dir), "bad.json"), "{not json");
    saveSession(dir, makeSession("good"));
    expect(listSessions(dir).map((x) => x.sessionId)).toEqual(["good"]);
    expect(loadSession(dir, "missing")).toBeNull();
  });
});
