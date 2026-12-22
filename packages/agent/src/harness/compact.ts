import type { ChatMessage } from "@spectre-agent/shared";

// ─── Deterministic context compaction (fx-style) ──────────────────────────────
// No model call: when history grows past budget, fold the oldest turns into one
// structured summary message and keep recent turns verbatim. Invariants:
//  - messages[0] stays role "user" (provider requirement)
//  - never cut inside a tool-call chain (assistant tool_use must keep its
//    tool_result); we only cut at user/assistant boundaries
//  - consecutive same-role messages are never produced (user,assistant pair)

const CHAR_BUDGET = 120_000;      // ~30k tokens of conversation
const KEEP_RECENT_MESSAGES = 12;  // verbatim tail
const LINE_CAP = 160;

export interface CompactResult {
  messages: ChatMessage[];
  compacted: boolean;
  foldedCount: number;
}

function estimateChars(messages: ChatMessage[]): number {
  let n = 0;
  for (const m of messages) {
    n += (m.content?.length ?? 0);
    if (m.toolCalls) n += JSON.stringify(m.toolCalls).length;
  }
  return n;
}

function snip(text: string | null | undefined, cap = LINE_CAP): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t.length > cap ? t.slice(0, cap - 1) + "…" : t;
}

/** Find a safe cut index: messages[cut] starts the kept region. */
function safeCutIndex(messages: ChatMessage[], fromEnd: number): number {
  let cut = Math.max(1, messages.length - fromEnd);
  // Walk forward until the kept region starts with an assistant message —
  // a summary-as-user + assistant next is always alternation-valid, and any
  // tool chain inside the folded prefix is complete by construction because
  // tool messages only ever follow the assistant that requested them.
  while (cut < messages.length && messages[cut].role !== "assistant") cut++;
  return cut;
}

/** Fold old turns into a summary message pair. Returns original array when under budget. */
export function maybeCompact(messages: ChatMessage[]): CompactResult {
  if (
    messages.length <= KEEP_RECENT_MESSAGES + 4 ||
    estimateChars(messages) <= CHAR_BUDGET
  ) {
    return { messages, compacted: false, foldedCount: 0 };
  }

  const cut = safeCutIndex(messages, KEEP_RECENT_MESSAGES);
  if (cut <= 1) return { messages, compacted: false, foldedCount: 0 };

  const folded = messages.slice(0, cut);
  const userReqs = folded.filter((m) => m.role === "user").map((m) => snip(m.content)).filter(Boolean);
  const assistantOutcomes = folded
    .filter((m) => m.role === "assistant" && m.content)
    .map((m) => snip(m.content))
    .filter(Boolean);
  const toolEvidence = folded
    .filter((m) => m.role === "tool")
    .map((m) => `${m.name ?? "tool"}: ${snip(m.content, 100)}`);

  const summaryText = [
    `[Earlier conversation compacted — ${folded.length} messages folded into this summary.]`,
    "",
    "Recent user requests:",
    ...userReqs.slice(-4).map((r) => `- ${r}`),
    "",
    "What was done:",
    ...assistantOutcomes.slice(-3).map((o) => `- ${o}`),
    "",
    "Tool evidence (recent):",
    ...toolEvidence.slice(-6).map((t) => `- ${t}`),
    "",
    "Continue from this state. If you need exact earlier content, re-read the files.",
  ].join("\n");

  return {
    messages: [
      { role: "user", content: summaryText },
      { role: "assistant", content: "Context noted — continuing from the summary." },
      ...messages.slice(cut),
    ],
    compacted: true,
    foldedCount: folded.length,
  };
}

/** In-place variant for the session's shared message array. Returns true if compacted. */
export function compactInPlace(messages: ChatMessage[]): { compacted: boolean; foldedCount: number } {
  const r = maybeCompact(messages);
  if (!r.compacted) return { compacted: false, foldedCount: 0 };
  messages.splice(0, messages.length, ...r.messages);
  return { compacted: true, foldedCount: r.foldedCount };
}
