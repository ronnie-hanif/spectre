import chalk from "chalk";
import { Finding } from "../../shared/src/types";
import { planPrompt, keyHints } from "../../tui/src/keys";

export interface PlannedFile {
  path: string; action: "create"|"modify"|"delete";
  description: string; securityNotes?: string; touches: string[];
}
export interface AgentPlan {
  summary: string; files: PlannedFile[]; estimatedFindings: Finding[];
  securityImpact: "none"|"low"|"medium"|"high"; requiresApproval: boolean;
}
export type PlanDecision = "approve"|"edit"|"abort";

const HIGH = [/auth|login|password|session|jwt|token|oauth/i,/payment|stripe/i,/admin|role|rbac/i,/crypto|encrypt|hash/i,/exec|spawn|eval/i,/sql|query|database/i];
const MED  = [/api|fetch|axios|http/i,/env|config/i,/upload|file/i];

function impact(files: PlannedFile[]): AgentPlan["securityImpact"] {
  const ctx = files.map(f=>f.path+" "+f.description).join(" ");
  if(HIGH.some(p=>p.test(ctx))) return "high";
  if(MED.some(p=>p.test(ctx)))  return "medium";
  if(files.some(f=>f.action==="delete")) return "low";
  return "none";
}

function notes(f: PlannedFile): string|undefined {
  const ctx = f.path+" "+f.description; const n: string[]=[];
  if(/auth|password/i.test(ctx))  n.push("auth — bcrypt+JWT enforced");
  if(/sql|database/i.test(ctx))   n.push("DB — parameterized queries");
  if(/\.env|config/i.test(ctx))   n.push("config — secret scan");
  if(/exec|spawn/i.test(ctx))     n.push("process — injection rules");
  return n.length? n.join("; ") : undefined;
}

export function buildPlan(summary: string, rawFiles: Omit<PlannedFile,"securityNotes">[], existing: Finding[]=[]): AgentPlan {
  const files = rawFiles.map(f=>({...f, securityNotes: notes(f as PlannedFile)}));
  const imp = impact(files);
  return { summary, files, estimatedFindings: existing, securityImpact: imp, requiresApproval: imp==="high"||existing.length>0 };
}

export function renderPlan(plan: AgentPlan): void {
  const ic = plan.securityImpact==="high"?chalk.hex("#E24B4A"):plan.securityImpact==="medium"?chalk.hex("#EF9F27"):plan.securityImpact==="low"?chalk.hex("#378ADD"):chalk.hex("#639922");
  console.log();
  console.log("  "+chalk.hex("#444441")("╭── ")+chalk.hex("#888780")("PLAN ")+ chalk.hex("#444441")("─".repeat(52)+"╮"));
  console.log("  "+chalk.hex("#F1EFE8").bold(plan.summary));
  console.log("  "+chalk.hex("#888780")("impact: ")+ic(plan.securityImpact.toUpperCase()));
  console.log();
  for(const f of plan.files){
    const [s,c]=f.action==="create"?["+ create",chalk.hex("#639922")]:f.action==="delete"?["- delete",chalk.hex("#E24B4A")]:["~ modify",chalk.hex("#EF9F27")];
    console.log("  "+c(s.padEnd(9))+chalk.hex("#F1EFE8")(f.path));
    console.log("  "+" ".repeat(9)+chalk.hex("#5F5E5A")(f.description));
    if(f.securityNotes) console.log("  "+" ".repeat(9)+chalk.hex("#5DCAA5")("⚑ ")+chalk.hex("#888780")(f.securityNotes));
  }
  if(plan.estimatedFindings.length>0){
    console.log();
    const crit=plan.estimatedFindings.filter(f=>f.severity==="critical").length;
    console.log("  "+chalk.hex("#E24B4A")("⚠  ")+chalk.hex("#888780")(`${plan.estimatedFindings.length} existing findings in scope`+(crit>0?` (${crit} critical)`:"")));
  }
  console.log();
  console.log("  "+chalk.hex("#444441")("╰"+"─".repeat(58)+"╯"));
  console.log();
  console.log("  "+keyHints([["a / ↵","approve"],["e","edit"],["x / esc","abort"]]));
  console.log();
}

export async function runPlanFlow(plan: AgentPlan, _dir: string): Promise<PlanDecision> {
  renderPlan(plan);
  return planPrompt({ autoApprove: !plan.requiresApproval });
}
