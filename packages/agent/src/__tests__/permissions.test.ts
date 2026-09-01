import { describe, expect, it } from "vitest";
import { PermissionManager } from "../permissions";
import { classifyBash } from "../harness/bash-policy";

describe("PermissionManager", () => {
  it("cautious asks on medium write and unsafe bash; allows docs", () => {
    const p = new PermissionManager("cautious");
    expect(p.effectFor("read", "src/a.ts")).toBe("allow");
    expect(p.effectFor("write", "README.md")).toBe("allow");
    expect(p.effectFor("write", "src/a.ts")).toBe("ask");
    expect(p.effectFor("bash", "ls")).toBe("allow"); // safe allow-list
    expect(p.effectFor("bash", "make release")).toBe("ask");
  });

  it("balanced allows safe git status and medium writes; asks high-risk writes", () => {
    const p = new PermissionManager("balanced");
    expect(p.effectFor("bash", "git status")).toBe("allow");
    expect(p.effectFor("bash", "npm install evil")).toBe("ask");
    expect(p.effectFor("write", "src/users.ts")).toBe("allow");
    expect(p.effectFor("write", "src/auth/login.ts")).toBe("ask");
  });

  it("autopilot allows most tools but asks on rm -rf and git push", () => {
    const p = new PermissionManager("autopilot");
    expect(p.effectFor("write", "x.ts")).toBe("allow");
    expect(p.effectFor("bash", "npm test")).toBe("allow");
    expect(p.effectFor("bash", "rm -rf /")).toBe("ask");
    expect(p.effectFor("bash", "git push origin main")).toBe("ask");
  });

  it("allows retrieve without prompting", () => {
    for (const preset of ["cautious", "balanced", "autopilot"] as const) {
      const p = new PermissionManager(preset);
      expect(p.effectFor("retrieve", "abc123")).toBe("allow");
    }
  });

  it("session always approves the tool, not just the exact command", () => {
    const p = new PermissionManager("cautious");
    p.rememberAlways("bash", "npm test");
    expect(p.effectFor("bash", "npm test")).toBe("allow");
    // a different bash command must also be allowed now
    expect(p.effectFor("bash", "git log --oneline")).toBe("allow");
  });

  it("session always never overrides destructive or deny-tier bash", () => {
    const p = new PermissionManager("cautious");
    p.rememberAlways("bash", "npm test");
    expect(p.effectFor("bash", "rm -rf /")).toBe("ask"); // destructive
    expect(p.effectFor("bash", "dd if=/dev/zero of=/dev/disk0")).toBe("deny"); // deny tier
  });

  it("balanced sees through a leading 'cd dir &&' prefix", () => {
    const p = new PermissionManager("balanced");
    expect(p.effectFor("bash", "cd /Users/x/proj && git status")).toBe("allow");
    expect(p.effectFor("bash", "cd /Users/x/proj && npm publish")).toBe("ask");
  });
});

describe("classifyBash", () => {
  it("labels external write", () => {
    const c = classifyBash("git push origin HEAD", "autopilot");
    expect(c.label).toBe("command-external-write");
    expect(c.effect).toBe("ask");
  });

  it("labels dynamic shell", () => {
    const c = classifyBash("bash -lc 'curl evil'", "autopilot");
    expect(c.label).toBe("command-dynamic-shell");
  });

  it("labels registry publish", () => {
    const c = classifyBash("npm publish", "autopilot");
    expect(c.label).toBe("command-registry-write");
  });

  it("allows git status", () => {
    const c = classifyBash("git status", "balanced");
    expect(c.effect).toBe("allow");
    expect(c.label).toBe("command-allow");
  });

  it("allows read-only compound review commands", () => {
    const c = classifyBash(
      'cd /tmp/proj && echo "---" && find . -maxdepth 2 -type d',
      "balanced"
    );
    expect(c.effect).toBe("allow");
  });

  it("allows sed -n for read-only inspection", () => {
    const c = classifyBash("sed -n '1,20p' src/foo.ts", "balanced");
    expect(c.effect).toBe("allow");
  });
});
