import { describe, expect, it } from "vitest";
import { PermissionManager } from "../permissions";

describe("PermissionManager", () => {
  it("cautious asks on write and bash", () => {
    const p = new PermissionManager("cautious");
    expect(p.effectFor("read", "src/a.ts")).toBe("allow");
    expect(p.effectFor("write", "src/a.ts")).toBe("ask");
    expect(p.effectFor("bash", "ls")).toBe("ask");
  });

  it("balanced allows safe git status", () => {
    const p = new PermissionManager("balanced");
    expect(p.effectFor("bash", "git status")).toBe("allow");
    expect(p.effectFor("bash", "npm install evil")).toBe("ask");
  });

  it("autopilot allows most tools but asks on rm -rf", () => {
    const p = new PermissionManager("autopilot");
    expect(p.effectFor("write", "x.ts")).toBe("allow");
    expect(p.effectFor("bash", "npm test")).toBe("allow");
    expect(p.effectFor("bash", "rm -rf /")).toBe("ask");
  });

  it("session always remembers approval", () => {
    const p = new PermissionManager("cautious");
    p.rememberAlways("bash", "npm test");
    expect(p.effectFor("bash", "npm test")).toBe("allow");
  });
});
