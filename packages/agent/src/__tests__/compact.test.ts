import { describe, expect, it } from "vitest";
import { maybeCompact, compactInPlace } from "../harness/compact";
import type { ChatMessage } from "@spectre-agent/shared";

function bigTurn(i: number): ChatMessage[] {
  return [
    { role: "user", content: `Request ${i}: ${"x".repeat(6000)}` },
    {
      role: "assistant",
      content: `Outcome ${i}`,
      toolCalls: [{ id: `tc-${i}`, name: "read", arguments: { path: "a.ts" } }],
    },
    { role: "tool", toolCallId: `tc-${i}`, name: "read", content: "y".repeat(6000) },
    { role: "assistant", content: `Done with ${i}` },
  ];
}

function validAlternation(messages: ChatMessage[]): boolean {
  if (messages[0]?.role !== "user") return false;
  for (let i = 1; i < messages.length; i++) {
    const prev = messages[i - 1], cur = messages[i];
    // tool messages must follow an assistant with toolCalls or another tool
    if (cur.role === "tool" && !(prev.role === "tool" || (prev.role === "assistant" && prev.toolCalls?.length))) return false;
    // assistant toolCalls must be followed by their tool results
    if (prev.role === "assistant" && prev.toolCalls?.length) {
      const need = new Set(prev.toolCalls.map((t) => t.id));
      for (const id of [...need]) {
        if (!messages.slice(i).some((m) => m.role === "tool" && m.toolCallId === id)) return false;
      }
    }
  }
  return true;
}

describe("deterministic compaction", () => {
  it("leaves small histories untouched", () => {
    const msgs: ChatMessage[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ];
    const r = maybeCompact(msgs);
    expect(r.compacted).toBe(false);
    expect(r.messages).toBe(msgs);
  });

  it("folds oversized histories into a summary and keeps the recent tail", () => {
    const msgs: ChatMessage[] = [];
    for (let i = 0; i < 15; i++) msgs.push(...bigTurn(i));
    const before = msgs.length;

    const r = maybeCompact(msgs);
    expect(r.compacted).toBe(true);
    expect(r.messages.length).toBeLessThan(before);
    expect(r.foldedCount).toBeGreaterThan(0);

    // summary pair at the head
    expect(r.messages[0].role).toBe("user");
    expect(r.messages[0].content).toContain("compacted");
    expect(r.messages[0].content).toContain("Request");
    expect(r.messages[1].role).toBe("assistant");

    // provider-facing invariants hold
    expect(validAlternation(r.messages)).toBe(true);
  });

  it("in-place variant splices the shared array", () => {
    const msgs: ChatMessage[] = [];
    for (let i = 0; i < 15; i++) msgs.push(...bigTurn(i));
    const res = compactInPlace(msgs);
    expect(res.compacted).toBe(true);
    expect(msgs[0].content).toContain("compacted");
    expect(validAlternation(msgs)).toBe(true);
  });

  it("no dangling tool calls after compaction", () => {
    const msgs: ChatMessage[] = [];
    for (let i = 0; i < 15; i++) msgs.push(...bigTurn(i));
    const r = maybeCompact(msgs);
    for (let i = 0; i < r.messages.length; i++) {
      const m = r.messages[i];
      if (m.role === "assistant" && m.toolCalls?.length) {
        const next = r.messages[i + 1];
        expect(next?.role).toBe("tool");
      }
    }
  });
});
