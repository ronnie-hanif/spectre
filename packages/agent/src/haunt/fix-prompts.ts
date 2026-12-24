import * as fs from "fs";
import * as path from "path";
import type { HauntFinding, HauntReport } from "@spectre-agent/shared";

// ─── Fix prompts (HAUNT.md §5) ───────────────────────────────────────────────
// Haunt never writes. --fix-prompts exports one self-contained prompt per
// confirmed (or not-fully-verified) finding; the user pastes a prompt into
// a normal Spectre chat and the fix goes through the ordinary gated write
// path (scan → gate → verify), like any other edit.

function fixPromptFor(f: HauntFinding): string {
  const v = f.verdict;
  const c = f.candidate;
  const lines = [
    `Fix this confirmed security finding in ${c.file} (line ${c.line}).`,
    ``,
    `Problem (${v.category ?? "security"}${v.severity ? `, ${v.severity}` : ""}): ${v.explanation}`,
  ];
  if (v.dataFlow) {
    lines.push(`Attacker path: ${v.dataFlow.source} reaches ${v.dataFlow.sink} via ${v.dataFlow.path.join(" → ")}.`);
  }
  if (v.suggestedFix) lines.push(`Suggested fix: ${v.suggestedFix}`);
  lines.push(
    ``,
    `Make the smallest change that closes this hole. Do not change unrelated behavior.`,
    `After fixing, run the project's tests and Spectre's verify step.`
  );
  return lines.join("\n");
}

export function buildFixPrompts(report: HauntReport): string {
  const fixable = [...report.confirmed, ...report.unverified];
  const out: string[] = [
    `# Fix prompts — ${report.hauntId}`,
    ``,
    `One prompt per finding that needs a fix (${fixable.length}). Paste a prompt into a Spectre chat;`,
    `the fix is applied as a normal gated write. Haunt itself never modifies code.`,
    ``,
  ];
  if (!fixable.length) {
    out.push(`Nothing to fix: no confirmed or unverified findings in this run.`);
    return out.join("\n") + "\n";
  }
  fixable.forEach((f, i) => {
    out.push(`## ${i + 1}. ${f.candidate.file}:${f.candidate.line} — ${f.verdict.category ?? "finding"}`);
    out.push("");
    out.push("```");
    out.push(fixPromptFor(f));
    out.push("```");
    out.push("");
  });
  return out.join("\n");
}

export function writeFixPrompts(dir: string, report: HauntReport): string {
  const file = path.join(dir, "fix-prompts.md");
  fs.writeFileSync(file, buildFixPrompts(report));
  return file;
}
