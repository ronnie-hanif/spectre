import * as fs from "fs";
import * as path from "path";

export interface Skill {
  name: string;
  description: string;
  body: string;
  userInvocable: boolean;
}

function skillsRoot(): string {
  // dist/harness → ../../skills  OR  src/harness → ../../skills
  const candidates = [
    path.resolve(__dirname, "..", "..", "skills"),
    path.resolve(__dirname, "..", "..", "..", "skills"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  if (!raw.startsWith("---")) return { meta: {}, body: raw };
  const end = raw.indexOf("\n---", 3);
  if (end === -1) return { meta: {}, body: raw };
  const fm = raw.slice(3, end).trim();
  const body = raw.slice(end + 4).replace(/^\n/, "");
  const meta: Record<string, string> = {};
  let currentKey = "";
  for (const line of fm.split("\n")) {
    const m = line.match(/^(\w[\w-]*)\s*:\s*(.*)$/);
    if (m) {
      currentKey = m[1];
      let val = m[2].trim();
      if (val === ">" || val === "|") val = "";
      meta[currentKey] = val;
    } else if (currentKey && line.match(/^\s+/)) {
      meta[currentKey] = (meta[currentKey] ? meta[currentKey] + " " : "") + line.trim();
    }
  }
  return { meta, body };
}

export function loadSkills(): Skill[] {
  const root = skillsRoot();
  if (!fs.existsSync(root)) return [];
  const skills: Skill[] = [];
  for (const dir of fs.readdirSync(root)) {
    const skillPath = path.join(root, dir, "SKILL.md");
    if (!fs.existsSync(skillPath)) continue;
    const raw = fs.readFileSync(skillPath, "utf8");
    const { meta, body } = parseFrontmatter(raw);
    skills.push({
      name: meta.name || dir,
      description: (meta.description || "").trim(),
      body,
      userInvocable: meta["user-invocable"] === "true",
    });
  }
  return skills;
}

export function getSkill(name: string): Skill | undefined {
  return loadSkills().find((s) => s.name === name);
}

export function formatSkillForPrompt(skill: Skill): string {
  return [
    `# Active skill: ${skill.name}`,
    "",
    skill.description ? `> ${skill.description}` : "",
    "",
    skill.body,
  ]
    .filter(Boolean)
    .join("\n");
}

export function listInvocableSkills(): Skill[] {
  return loadSkills().filter((s) => s.userInvocable);
}
