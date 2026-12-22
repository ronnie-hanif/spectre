import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import {
  buildSystemPrompt,
} from "../system";
import {
  createHarnessState,
  formatSkillForPrompt,
  getSkill,
  loadSkills,
  phaseAllowsProductWrite,
} from "../harness";
import { SECURITY_DEFAULTS, formatSecurityDefaultsBlock } from "@spectre-agent/shared";

/** Soft budget: skills should not restate gates already in code. */
const MAX_SKILL_BYTES = 900;
const BANNED_SKILL_PHRASES = [
  "deeply",
  "intricacies",
  "don't stop at skim",
  "Borrowed from proven agent harnesses",
];

describe("prompt budget / no dead prose", () => {
  it("keeps each skill under byte budget", () => {
    const root = path.resolve(__dirname, "../../skills");
    for (const dir of fs.readdirSync(root)) {
      const p = path.join(root, dir, "SKILL.md");
      if (!fs.existsSync(p)) continue;
      const bytes = Buffer.byteLength(fs.readFileSync(p, "utf8"), "utf8");
      expect(bytes, `${dir} SKILL.md is ${bytes} bytes`).toBeLessThanOrEqual(MAX_SKILL_BYTES);
    }
  });

  it("skills do not contain banned fluff phrases", () => {
    for (const skill of loadSkills()) {
      const text = formatSkillForPrompt(skill).toLowerCase();
      for (const phrase of BANNED_SKILL_PHRASES) {
        expect(text.includes(phrase.toLowerCase()), `${skill.name} contains "${phrase}"`).toBe(
          false
        );
      }
    }
  });

  it("system prompt stays lean and pulls shared SECURITY_DEFAULTS", () => {
    const prompt = buildSystemPrompt("/tmp/proj", createHarnessState());
    expect(prompt.length).toBeLessThan(3500);
    expect(prompt).toContain(SECURITY_DEFAULTS[0].slice(0, 24));
    expect(prompt).not.toMatch(/Borrowed from proven/);
    expect(prompt).not.toMatch(/Never let implementation run ahead/);
  });

  it("SECURITY_DEFAULTS is the single list used by formatSecurityDefaultsBlock", () => {
    const block = formatSecurityDefaultsBlock();
    expect(SECURITY_DEFAULTS.length).toBe(8);
    for (const rule of SECURITY_DEFAULTS) {
      expect(block).toContain(rule.slice(0, 20));
    }
  });
});

describe("gates need no skill prose", () => {
  it("phase gate works without reading skill body", () => {
    const h = createHarnessState();
    h.phase = "research";
    expect(phaseAllowsProductWrite(h)).toBe(false);
    h.phase = "chat";
    expect(phaseAllowsProductWrite(h)).toBe(true);
  });

  it("skills still load by name after prune", () => {
    expect(getSkill("spectre-orchestrator")?.name).toBe("spectre-orchestrator");
    expect(getSkill("spectre-finish")?.body).toMatch(/VERIFY/);
  });
});
