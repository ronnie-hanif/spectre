/** Deterministic task complexity routing — no LLM required. */

export type TaskComplexity = "conversational" | "tiny" | "standard" | "complex";

const TINY_RE =
  /\b(typo|typos|spelling|format|formatting|lint|whitespace|readme|docs?|comment|comments|rename variable|null check|one[- ]line|single[- ]line|trivial|nit|css|style only|config flag|changelog)\b/i;

const COMPLEX_RE =
  /\b(auth|authorization|authorisation|oauth|sso|permission|rbac|acl|security|secret|secrets|encrypt|crypto|migration|migrations|schema|database|infra|infrastructure|ci\/?cd|pipeline|deploy|kubernetes|terraform|dockerfile|docker-compose|architecture|refactor (the )?(whole|entire|large)|rewrite|breaking change|public api)\b/i;

const MULTI_FILE_HINT =
  /\b(across|multi[- ]file|several files|many files|throughout|codebase[- ]wide)\b/i;

/** Action verbs that mean this is work, not chat — even if phrased as a question. */
const WORK_HINT =
  /\b(implement|fix|add|create|build|write|edit|change|update|remove|delete|refactor|migrate|deploy|push|commit|merge|patch|ship|exclude|annotate|open a pr)\b/i;

/** Session / identity / acknowledgment — answer in plain language, no harness scaffolding. */
const META_RE =
  /\b(what model|which model|who are you|what are you|your (model|version|provider|preset)|how (are|do) you|can you see|do you (know|have)|what('s| is) (your|the) (model|provider|status|preset))\b/i;

const ACK_RE =
  /^(thanks|thank you|ok|okay|got it|cool|nice|yes|no|yep|nope|lgtm|sounds good|great|perfect|nvm|never ?mind|sure|please|go ahead|do it)[\s!.]*$/i;

/** Read-only review / exploration — not implement work. */
const REVIEW_RE =
  /\b(review|audit|assess|evaluate|inspect|analyze|analyse|explore|look over|look at|tell me about|walk me through|summarize|summarise|understand)\b/i;

/**
 * Classify a freeform user request with cheap heuristics.
 * Explicit slash harness commands remain overrides and are not classified here.
 */
export function classifyTaskComplexity(input: string): TaskComplexity {
  const text = input.trim();
  if (!text) return "standard";

  if (COMPLEX_RE.test(text)) return "complex";
  if (ACK_RE.test(text) || META_RE.test(text)) return "conversational";
  // Review/audit without implement verbs → quiet read-only mode (no plan theater)
  if (REVIEW_RE.test(text) && !WORK_HINT.test(text)) return "conversational";
  // Short questions without work verbs → chat, not plan/implement theater
  if (text.endsWith("?") && text.length < 220 && !WORK_HINT.test(text)) {
    return "conversational";
  }
  if (TINY_RE.test(text) && !MULTI_FILE_HINT.test(text) && text.length < 220) {
    return "tiny";
  }
  if (MULTI_FILE_HINT.test(text) || text.length > 400) return "standard";
  if (TINY_RE.test(text)) return "tiny";
  return "standard";
}

export function describeComplexity(c: TaskComplexity): string {
  if (c === "conversational") return "conversational — answer directly";
  if (c === "tiny") return "tiny — implement → incremental check → light verify";
  if (c === "complex") return "complex — research → plan → approve → implement → full verify";
  return "standard — light plan → implement → verify";
}
