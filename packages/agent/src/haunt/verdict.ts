import type { DismissalReason, Severity, Verdict } from "@spectre-agent/shared";

export const DISMISSAL_REASONS: DismissalReason[] = [
  "input-validated",
  "not-reachable",
  "framework-protected",
  "test-only",
  "false-pattern",
  "other",
];

const SEVERITIES: Severity[] = ["critical", "warning", "info"];

/** Pull the first JSON object out of a model response (fences/prose tolerated). */
export function extractVerdictJson(text: string): unknown | null {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const hay = fenced ? fenced[1] : text;
  const start = hay.indexOf("{");
  if (start === -1) return null;
  // Walk to the matching close brace.
  let depth = 0;
  for (let i = start; i < hay.length; i++) {
    if (hay[i] === "{") depth++;
    else if (hay[i] === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(hay.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export type VerdictValidation =
  | { ok: true; verdict: Verdict }
  | { ok: false; errors: string[] };

/**
 * Validate a raw model-produced object against the HAUNT.md §7.2 schema.
 * Evidence rules are mechanical: confirmed needs severity + a data-flow
 * path with at least one file:line step; dismissed needs a reason code.
 */
export function validateVerdict(raw: unknown, candidateId: string): VerdictValidation {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") {
    return { ok: false, errors: ["verdict is not a JSON object"] };
  }
  const v = raw as Record<string, unknown>;
  const outcome = v.outcome;
  if (outcome !== "confirmed" && outcome !== "dismissed" && outcome !== "needs-human") {
    errors.push(`outcome must be confirmed | dismissed | needs-human, got ${JSON.stringify(outcome)}`);
  }
  if (typeof v.explanation !== "string" || v.explanation.trim().length < 10) {
    errors.push("explanation is required (plain language, at least a sentence)");
  }
  if (outcome === "confirmed") {
    if (!SEVERITIES.includes(v.severity as Severity)) {
      errors.push("confirmed verdict requires severity: critical | warning | info");
    }
    if (typeof v.category !== "string" || !v.category.trim()) {
      errors.push("confirmed verdict requires a category (e.g. sql-injection)");
    }
    const df = v.dataFlow as Record<string, unknown> | undefined;
    if (!df || typeof df.source !== "string" || typeof df.sink !== "string") {
      errors.push("confirmed verdict requires dataFlow.source and dataFlow.sink");
    } else if (
      !Array.isArray(df.path) ||
      df.path.length === 0 ||
      !df.path.every((p) => typeof p === "string" && /\w+:\d+/.test(p))
    ) {
      errors.push("confirmed verdict requires dataFlow.path: non-empty file:line steps (evidence or it didn't happen)");
    }
    if (typeof v.suggestedFix !== "string" || !v.suggestedFix.trim()) {
      errors.push("confirmed verdict requires a suggestedFix");
    }
  }
  if (outcome === "dismissed") {
    if (!DISMISSAL_REASONS.includes(v.dismissalReason as DismissalReason)) {
      errors.push(`dismissed verdict requires dismissalReason: ${DISMISSAL_REASONS.join(" | ")}`);
    }
  }
  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    verdict: {
      candidateId,
      outcome: outcome as Verdict["outcome"],
      severity: v.severity as Severity | undefined,
      category: typeof v.category === "string" ? v.category : undefined,
      dataFlow: v.dataFlow as Verdict["dataFlow"],
      dismissalReason: v.dismissalReason as DismissalReason | undefined,
      dismissalNote: typeof v.dismissalNote === "string" ? v.dismissalNote : undefined,
      explanation: (v.explanation as string).trim(),
      suggestedFix: typeof v.suggestedFix === "string" ? v.suggestedFix : undefined,
    },
  };
}
