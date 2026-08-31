/** Deterministic task complexity routing — no LLM required. */

export type TaskComplexity = "tiny" | "standard" | "complex";

const TINY_RE =
  /\b(typo|typos|spelling|format|formatting|lint|whitespace|readme|docs?|comment|comments|rename variable|null check|one[- ]line|single[- ]line|trivial|nit|css|style only|config flag|changelog)\b/i;

const COMPLEX_RE =
  /\b(auth|authorization|authorisation|oauth|sso|permission|rbac|acl|security|secret|secrets|encrypt|crypto|migration|migrations|schema|database|infra|infrastructure|ci\/?cd|pipeline|deploy|kubernetes|terraform|dockerfile|docker-compose|architecture|refactor (the )?(whole|entire|large)|rewrite|breaking change|public api)\b/i;

const MULTI_FILE_HINT =
  /\b(across|multi[- ]file|several files|many files|throughout|codebase[- ]wide)\b/i;

/**
 * Classify a freeform user request with cheap heuristics.
 * Explicit slash harness commands remain overrides and are not classified here.
 */
export function classifyTaskComplexity(input: string): TaskComplexity {
  const text = input.trim();
  if (!text) return "standard";

  if (COMPLEX_RE.test(text)) return "complex";
  if (TINY_RE.test(text) && !MULTI_FILE_HINT.test(text) && text.length < 220) {
    return "tiny";
  }
  if (MULTI_FILE_HINT.test(text) || text.length > 400) return "standard";
  if (TINY_RE.test(text)) return "tiny";
  return "standard";
}

export function describeComplexity(c: TaskComplexity): string {
  if (c === "tiny") return "tiny — implement → incremental check → light verify";
  if (c === "complex") return "complex — research → plan → approve → implement → full verify";
  return "standard — light plan → implement → verify";
}
