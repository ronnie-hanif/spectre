import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export type SkillSource = "builtin" | "user" | "project";

export interface Skill {
  name: string;
  description: string;
  body: string;
  userInvocable: boolean;
  /** Where this skill was loaded from (0.3.0: shared .agents/skills). */
  source: SkillSource;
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

function loadSkillsFrom(root: string, source: SkillSource): Skill[] {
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
      source,
    });
  }
  return skills;
}

/** User-level shared skills root: ~/.agents/skills (fx/AGENTS convention). */
export function userSkillsRoot(): string {
  return (
    process.env.SPECTRE_SKILLS_HOME ||
    path.join(os.homedir(), ".agents", "skills")
  );
}

/** Project-level shared skills root: <project>/.agents/skills. */
export function projectSkillsRoot(projectDir: string): string {
  return path.join(path.resolve(projectDir), ".agents", "skills");
}

/**
 * All skills visible in a project: built-ins + shared skills from
 * ~/.agents/skills and <project>/.agents/skills (the cross-tool convention —
 * the same directories fx and other agents read).
 *
 * Precedence on name collision: builtin > project > user. Built-ins always
 * win so a shared skill can never shadow Spectre's own gate workflows.
 * Catalog use is lazy: callers list name+description only; the body is
 * loaded into the prompt only for the ACTIVE skill.
 */
export function loadSkills(projectDir?: string): Skill[] {
  const byName = new Map<string, Skill>();
  for (const s of loadSkillsFrom(userSkillsRoot(), "user")) byName.set(s.name, s);
  if (projectDir) {
    for (const s of loadSkillsFrom(projectSkillsRoot(projectDir), "project")) {
      byName.set(s.name, s);
    }
  }
  for (const s of loadSkillsFrom(skillsRoot(), "builtin")) byName.set(s.name, s);
  return [...byName.values()];
}

export function getSkill(name: string, projectDir?: string): Skill | undefined {
  return loadSkills(projectDir).find((s) => s.name === name);
}

/**
 * Prompt block listing SHARED skills (name + description + source only —
 * bodies stay on disk until a skill is activated with /skill).
 */
export function formatSkillsCatalog(projectDir: string): string {
  const shared = loadSkills(projectDir).filter((s) => s.source !== "builtin");
  if (shared.length === 0) return "";
  const lines = shared.map(
    (s) => `- ${s.name} (${s.source}) — ${s.description || "no description"}`
  );
  return `
Shared skills available (from .agents/skills — activate with /skill <name>;
only the active skill's full text is loaded):
${lines.join("\n")}
`;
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

export function listInvocableSkills(projectDir?: string): Skill[] {
  return loadSkills(projectDir).filter((s) => s.userInvocable);
}
