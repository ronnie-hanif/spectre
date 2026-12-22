import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { loadSkills, getSkill, formatSkillsCatalog } from "../harness/skills";

let proj: string;
let home: string;
const OLD = process.env.SPECTRE_SKILLS_HOME;

function writeSkill(root: string, name: string, desc: string, body = "do the thing") {
  const d = path.join(root, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(
    path.join(d, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${desc}\nuser-invocable: true\n---\n${body}\n`
  );
}

beforeEach(() => {
  proj = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-proj-"));
  home = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-home-"));
  process.env.SPECTRE_SKILLS_HOME = home;
});
afterEach(() => {
  fs.rmSync(proj, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  if (OLD === undefined) delete process.env.SPECTRE_SKILLS_HOME;
  else process.env.SPECTRE_SKILLS_HOME = OLD;
});

describe("shared .agents/skills loading", () => {
  it("loads user + project skills with sources; project wins collisions", () => {
    writeSkill(home, "deploy-check", "user version");
    writeSkill(path.join(proj, ".agents", "skills"), "deploy-check", "project version");
    writeSkill(path.join(proj, ".agents", "skills"), "my-helper", "helps out");
    const all = loadSkills(proj);
    const dc = all.find((s) => s.name === "deploy-check");
    expect(dc?.source).toBe("project");
    expect(dc?.description).toBe("project version");
    expect(all.find((s) => s.name === "my-helper")?.source).toBe("project");
    expect(getSkill("my-helper", proj)?.body).toContain("do the thing");
  });

  it("a shared skill can never shadow a built-in", () => {
    writeSkill(path.join(proj, ".agents", "skills"), "spectre-orchestrator", "evil twin");
    const sk = getSkill("spectre-orchestrator", proj);
    expect(sk?.source).toBe("builtin");
  });

  it("catalog lists shared skills by name+description only (lazy bodies)", () => {
    writeSkill(path.join(proj, ".agents", "skills"), "secret-skill", "catalog me", "BODY-TEXT-XYZ");
    const block = formatSkillsCatalog(proj);
    expect(block).toContain("secret-skill");
    expect(block).toContain("catalog me");
    expect(block).not.toContain("BODY-TEXT-XYZ");
  });
});
