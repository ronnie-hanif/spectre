import * as fs from "fs";
import * as path from "path";
import type {
  HauntCandidate,
  HauntFinding,
  HauntReport,
  HauntRun,
  Revalidation,
  TrafficLight,
  Verdict,
} from "@spectre-agent/shared";

// ─── Report builder (HAUNT.md §7.4, §5, §14 decision 2) ─────────────────────
// Pure: findings.json and report.md are computed entirely from run state.
// Every number in the markdown is countable from the HauntReport object.

export function computeTrafficLight(report: Omit<HauntReport, "trafficLight" | "generatedAt" | "hauntId">): TrafficLight {
  if (report.confirmed.some((f) => f.verdict.severity === "critical")) return "serious";
  if (
    report.confirmed.length > 0 ||
    report.unverified.length > 0 ||
    report.needsHuman.length > 0 || // §14.2: open needs-human holds the light
    report.errors.length > 0 ||
    report.capped
  ) {
    return "fix-first";
  }
  return "safe";
}

export function buildReport(args: {
  run: HauntRun;
  candidates: HauntCandidate[];
  verdicts: Verdict[];
  revalidations: Revalidation[];
  errors: Record<string, string>;
  spendUsd: number;
}): HauntReport {
  const byId = new Map(args.candidates.map((c) => [c.id, c]));
  const revalById = new Map(args.revalidations.map((r) => [r.candidateId, r]));

  const confirmed: HauntFinding[] = [];
  const unverified: HauntFinding[] = [];
  const needsHuman: HauntFinding[] = [];
  const refuted: HauntFinding[] = [];
  const dismissed: HauntFinding[] = [];

  for (const verdict of args.verdicts) {
    const candidate = byId.get(verdict.candidateId);
    if (!candidate) continue;
    const finding: HauntFinding = {
      candidate,
      verdict,
      revalidation: revalById.get(verdict.candidateId),
    };
    if (verdict.outcome === "dismissed") dismissed.push(finding);
    else if (verdict.outcome === "needs-human") needsHuman.push(finding);
    else if (finding.revalidation?.outcome === "refuted") refuted.push(finding);
    else if (finding.revalidation?.outcome === "survived") confirmed.push(finding);
    else unverified.push(finding); // uncertain or never revalidated
  }

  const partial = {
    confirmed,
    unverified,
    needsHuman,
    refuted,
    dismissed,
    errors: Object.entries(args.errors).map(([candidateId, error]) => ({ candidateId, error })),
    spendUsd: args.spendUsd,
    capped: args.run.status === "capped",
  };
  return {
    hauntId: args.run.hauntId,
    generatedAt: new Date().toISOString(),
    trafficLight: computeTrafficLight(partial),
    ...partial,
  };
}

/**
 * Human-readable one-liner for a provider/investigator error. Raw provider
 * payloads (huge JSON blobs, embedded failed generations) made the dogfood
 * report unreadable for the non-expert reader it exists for — findings.json
 * keeps the full text for auditing; report.md gets this summary.
 */
export function summarizeError(error: string): string {
  let text = error.replace(/\s+/g, " ").trim();
  const status = text.match(/^(\S+ (?:\d{3}):)/)?.[1] ?? text.match(/^(\d{3})\b/)?.[1];
  const code = text.match(/"code"\s*:\s*"([a-z_]+)"/)?.[1];
  const msg = text.match(/"message"\s*:\s*"([^"]{10,300})"/)?.[1];
  if (msg) {
    text = `${status ? status + " " : ""}${msg}${code ? ` (${code})` : ""}`;
  } else {
    const brace = text.indexOf("{");
    if (brace > 0) text = text.slice(0, brace).trim();
  }
  return text.length > 280 ? text.slice(0, 277) + "…" : text;
}

const LIGHT_LABEL: Record<TrafficLight, string> = {
  safe: "🟢 Safe to share",
  "fix-first": "🟡 Fix before sharing",
  serious: "🔴 Serious problems",
};

function findingSection(f: HauntFinding, opts: { refuted?: boolean } = {}): string {
  const v = f.verdict;
  const c = f.candidate;
  const lines: string[] = [];
  lines.push(`### ${v.category ?? "finding"} — ${c.file}:${c.line}`);
  lines.push("");
  lines.push(`**What it is:** ${v.explanation}`);
  if (v.dataFlow) {
    lines.push("");
    lines.push(`**How an attacker gets there:** ${v.dataFlow.source} → ${v.dataFlow.sink}`);
    lines.push(`**Path:** ${v.dataFlow.path.join(" → ")}`);
  }
  if (v.severity) lines.push(`**Severity:** ${v.severity}`);
  if (opts.refuted && f.revalidation?.refutation) {
    lines.push("");
    lines.push(`**Why this was dismissed on re-check:** ${f.revalidation.refutation}`);
  }
  if (v.suggestedFix && !opts.refuted) {
    lines.push("");
    lines.push(`**Fix:** ${v.suggestedFix}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function renderReportMarkdown(report: HauntReport, run: HauntRun): string {
  const out: string[] = [];
  out.push(`# 👻 Haunt report — ${report.hauntId}`);
  out.push("");
  out.push(`## ${LIGHT_LABEL[report.trafficLight]}`);
  out.push("");
  if (report.capped) {
    out.push(`> ⚠️ This run stopped early (a cost/duration cap was hit). Results are partial — some candidates were not investigated or re-checked. Resume with \`spectre haunt --resume\`.`);
    out.push("");
  }
  out.push(
    `Investigated ${run.candidateCount} candidates · confirmed ${report.confirmed.length} · unverified ${report.unverified.length} · needs a human ${report.needsHuman.length} · refuted on re-check ${report.refuted.length} · dismissed ${report.dismissed.length} · errors ${report.errors.length}`
  );
  out.push(`Spend: $${report.spendUsd.toFixed(4)} of $${run.caps.maxCostUsd} cap · model ${run.model ?? "?"}`);
  out.push("");

  if (report.confirmed.length) {
    out.push(`## Confirmed problems (survived re-check)`);
    out.push("");
    for (const f of report.confirmed) out.push(findingSection(f));
  }
  if (report.unverified.length) {
    out.push(`## Confirmed by the investigator, not fully re-checked`);
    out.push("");
    out.push(`Treat these as real until a human says otherwise.`);
    out.push("");
    for (const f of report.unverified) out.push(findingSection(f));
  }
  if (report.needsHuman.length) {
    out.push(`## Needs your judgement`);
    out.push("");
    out.push(`The investigator couldn't call these either way — and while any are open, this report can't say "safe to share".`);
    out.push("");
    for (const f of report.needsHuman) out.push(findingSection(f));
  }
  if (report.refuted.length || report.dismissed.length || report.errors.length) {
    out.push(`## Appendix — checked and set aside`);
    out.push("");
    for (const f of report.refuted) out.push(findingSection(f, { refuted: true }));
    for (const f of report.dismissed) {
      out.push(`### dismissed — ${f.candidate.file}:${f.candidate.line}`);
      out.push("");
      out.push(`Reason: \`${f.verdict.dismissalReason}\`${f.verdict.dismissalNote ? ` — ${f.verdict.dismissalNote}` : ""}. ${f.verdict.explanation}`);
      out.push("");
    }
    for (const e of report.errors) {
      out.push(`### error — ${e.candidateId}`);
      out.push("");
      out.push(`Investigation failed: ${summarizeError(e.error)}`);
      out.push("");
    }
  }
  if (
    report.confirmed.length === 0 && report.unverified.length === 0 &&
    report.needsHuman.length === 0 && report.errors.length === 0
  ) {
    out.push(`Nothing the investigator found held up as a real problem. Dismissed candidates are listed in the appendix of findings.json.`);
    out.push("");
  }
  return out.join("\n");
}

export function writeReport(dir: string, report: HauntReport, run: HauntRun): void {
  fs.writeFileSync(path.join(dir, "findings.json"), JSON.stringify(report, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "report.md"), renderReportMarkdown(report, run));
}
