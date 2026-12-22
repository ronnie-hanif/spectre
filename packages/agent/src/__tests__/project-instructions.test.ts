import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  findAgentsFiles,
  loadProjectInstructions,
  formatProjectInstructions,
} from "../harness/project-instructions";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-agents-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("AGENTS.md project instructions", () => {
  it("loads root + nested files, root first, with scopes", () => {
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "Root rule: use pnpm.");
    fs.mkdirSync(path.join(dir, "packages", "api"), { recursive: true });
    fs.writeFileSync(path.join(dir, "packages", "api", "AGENTS.md"), "API rule: zod schemas.");
    const files = loadProjectInstructions(dir);
    expect(files).toHaveLength(2);
    expect(files[0].scope).toBe(".");
    expect(files[1].scope).toBe(path.join("packages", "api"));
    const block = formatProjectInstructions(dir);
    expect(block).toContain("use pnpm");
    expect(block).toContain("zod schemas");
    expect(block).toContain("NEVER override");
  });

  it("skips node_modules and empty files; empty project yields no block", () => {
    fs.mkdirSync(path.join(dir, "node_modules", "x"), { recursive: true });
    fs.writeFileSync(path.join(dir, "node_modules", "x", "AGENTS.md"), "should not load");
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "   \n");
    expect(findAgentsFiles(dir)).toHaveLength(1); // root found, node_modules skipped
    expect(formatProjectInstructions(dir)).toBe("");
  });

  it("caps oversized files at 8 KB with a truncation marker", () => {
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "x".repeat(20_000));
    const files = loadProjectInstructions(dir);
    expect(files[0].content.length).toBeLessThan(9_000);
    expect(files[0].content).toContain("truncated at 8 KB");
  });
});
