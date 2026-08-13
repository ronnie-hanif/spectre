import * as fs from "fs";
import * as path from "path";
import chalk from "chalk";
import { Finding } from "../../shared/src/types";
import { diffPrompt, keyHints } from "../../tui/src/keys";

export interface FileDiff {
  relativePath: string; action: "create"|"modify"|"delete";
  originalContent?: string; newContent?: string; findings: Finding[];
}
export type DiffDecision = "accept"|"reject"|"accept-all"|"reject-all";
export interface DiffReviewResult { accepted: FileDiff[]; rejected: FileDiff[]; }

// ── Diff renderer ──────────────────────────────────────────────────────────────

export function renderDiff(diff: FileDiff, index: number, total: number): void {
  const crit = diff.findings.filter(f=>f.severity==="critical").length;
  const warn = diff.findings.filter(f=>f.severity==="warning").length;
  const statusColor = crit>0?chalk.hex("#E24B4A"):warn>0?chalk.hex("#EF9F27"):chalk.hex("#1D9E75");
  const statusText = crit>0?`${crit} critical`:warn>0?`${warn} warnings`:"clean";

  console.log();
  console.log(
    "  "+chalk.hex("#444441")("╭──")+" "+
    chalk.hex("#888780")(`${index}/${total}`)+" "+
    chalk.hex("#444441")("─".repeat(40))+"  "+
    statusColor(statusText)
  );
  console.log("  "+chalk.hex("#444441")("│")+" "+chalk.hex("#F1EFE8").bold(diff.relativePath));
  console.log("  "+chalk.hex("#444441")("├"+"─".repeat(58)));

  const lines = buildDiffLines(diff);
  for(const [type, content] of lines.slice(0,80)){
    const pre = "  "+chalk.hex("#444441")("│")+" ";
    if(type==="hunk")    console.log(pre+chalk.hex("#378ADD")(content));
    else if(type==="add")    console.log(pre+chalk.hex("#639922")(content.slice(0,72)));
    else if(type==="remove") console.log(pre+chalk.hex("#E24B4A")(content.slice(0,72)));
    else if(type==="context")console.log(pre+chalk.hex("#5F5E5A")(content.slice(0,72)));
    else if(type==="finding")console.log(pre+chalk.bgHex("#3D1414").hex("#F09595")(" "+content.slice(0,68)+" "));
  }
  if(lines.length>80) console.log("  "+chalk.hex("#444441")("│")+" "+chalk.hex("#5F5E5A")(`  ...${lines.length-80} more lines`));
  console.log("  "+chalk.hex("#444441")("╰"+"─".repeat(58)));
  console.log();
  console.log("  "+keyHints([["y/a/↵","accept"],["n/d","reject"],["A","accept all"],["D","drop all"],["?","help"]]));
}

// ── Review loop ────────────────────────────────────────────────────────────────

export async function runDiffReview(diffs: FileDiff[]): Promise<DiffReviewResult> {
  const accepted: FileDiff[] = [];
  const rejected: FileDiff[] = [];

  console.log();
  console.log("  "+chalk.hex("#888780")(`reviewing ${diffs.length} file${diffs.length>1?"s":""}  —  each requires approval before writing to disk`));

  for(let i=0; i<diffs.length; i++){
    const diff = diffs[i];
    renderDiff(diff, i+1, diffs.length);
    const hasCritical = diff.findings.some(f=>f.severity==="critical");
    const decision = await diffPrompt({ isLast: i===diffs.length-1, hasCritical });

    if(decision==="accept"){ accepted.push(diff); }
    else if(decision==="reject"){ rejected.push(diff); }
    else if(decision==="accept-all"){ accepted.push(diff, ...diffs.slice(i+1)); break; }
    else if(decision==="reject-all"){ rejected.push(diff, ...diffs.slice(i+1)); break; }
  }

  console.log();
  console.log(
    "  "+chalk.hex("#1D9E75")(`✓ ${accepted.length} accepted`)+
    "   "+chalk.hex("#E24B4A")(`✗ ${rejected.length} rejected`)
  );
  console.log();
  return { accepted, rejected };
}

// ── Diff builder ───────────────────────────────────────────────────────────────

function buildDiffLines(diff: FileDiff): string[][] {
  const lines: string[][] = [];
  if(diff.action==="delete"){ lines.push(["hunk",`deleted file`]); return lines; }
  if(diff.action==="create"){
    lines.push(["hunk","new file"]);
    (diff.newContent??"").split("\n").forEach((line,i)=>{
      lines.push(["add","+"+line]);
      const f = diff.findings.find(f=>f.line===i+1);
      if(f) lines.push(["finding",`⚑ ${f.severity.toUpperCase()}: ${f.title} → ${f.fix}`]);
    });
    return lines;
  }
  // Modify
  const orig = (diff.originalContent??"").split("\n");
  const next = (diff.newContent??"").split("\n");
  lines.push(["hunk",`@@ -1,${orig.length} +1,${next.length} @@`]);
  const maxLen = Math.max(orig.length, next.length);
  for(let i=0;i<maxLen;i++){
    if(i>=orig.length){
      lines.push(["add","+"+next[i]]);
      const f=diff.findings.find(f=>f.line===i+1);
      if(f) lines.push(["finding",`⚑ ${f.severity.toUpperCase()}: ${f.title} → ${f.fix}`]);
    } else if(i>=next.length){
      lines.push(["remove","-"+orig[i]]);
    } else if(orig[i]===next[i]){
      lines.push(["context"," "+orig[i]]);
    } else {
      lines.push(["remove","-"+orig[i]]);
      lines.push(["add","+"+next[i]]);
      const f=diff.findings.find(f=>f.line===i+1);
      if(f) lines.push(["finding",`⚑ ${f.severity.toUpperCase()}: ${f.title} → ${f.fix}`]);
    }
  }
  return lines;
}
