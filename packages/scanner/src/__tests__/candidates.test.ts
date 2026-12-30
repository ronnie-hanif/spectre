import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { collectCandidates, redactSecretsInText } from "../candidates";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "spectre-cand-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("collectCandidates (sink patterns, findings off)", () => {
  it("finds sink-pattern candidates with file/line/trigger", () => {
    fs.writeFileSync(path.join(dir, "app.ts"), [
      "const q = \"SELECT * FROM users WHERE id = \" + userId;",
      "el.innerHTML = html;",
      "eval(userCode);",
    ].join("\n"));
    const { candidates, filesScanned } = collectCandidates(dir, { includeFindings: false });
    expect(filesScanned).toBe(1);
    const triggers = candidates.map((c) => c.trigger);
    expect(triggers).toContain("sql-string-build");
    expect(triggers).toContain("innerhtml-sink");
    expect(triggers).toContain("code-exec");
    const sql = candidates.find((c) => c.trigger === "sql-string-build")!;
    expect(sql.file).toBe("app.ts");
    expect(sql.line).toBe(1);
    expect(sql.source).toBe("sink-pattern");
    expect(sql.status).toBe("queued");
  });

  it("dedupes repeated pattern hits on the same line", () => {
    fs.writeFileSync(path.join(dir, "a.ts"), "eval(eval(x));\n");
    const { candidates } = collectCandidates(dir, { includeFindings: false });
    expect(candidates.filter((c) => c.trigger === "code-exec")).toHaveLength(1);
  });

  it("respects maxCandidates and reports truncation", () => {
    const lines = Array.from({ length: 10 }, (_, i) => `eval(x${i});`).join("\n");
    fs.writeFileSync(path.join(dir, "a.ts"), lines);
    const { candidates, truncated } = collectCandidates(dir, { includeFindings: false, maxCandidates: 3 });
    expect(candidates).toHaveLength(3);
    expect(truncated).toBe(true);
  });

  it("never collects candidates from .spectre state (haunt artifacts, sessions)", () => {
    fs.mkdirSync(path.join(dir, ".spectre", "haunts", "haunt-x"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".spectre", "haunts", "haunt-x", "artifact.ts"),
      "eval(oldFinding);\nel.innerHTML = oldHtml;\n"
    );
    fs.writeFileSync(path.join(dir, "app.ts"), "eval(userCode);\n");
    const { candidates, filesScanned } = collectCandidates(dir, { includeFindings: false });
    expect(filesScanned).toBe(1);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((c) => !c.file.startsWith(".spectre"))).toBe(true);
  });

  it("redacts secrets inside candidate windows", () => {
    const key = "sk-ant-" + "a".repeat(48);
    fs.writeFileSync(path.join(dir, "a.ts"), `const k = "${key}";\neval(x);\n`);
    const { candidates } = collectCandidates(dir, { includeFindings: false });
    const ev = candidates.find((c) => c.trigger === "code-exec")!;
    expect(ev.window).not.toContain(key);
    expect(ev.window).toContain("[REDACTED:anthropic_api_key]");
  });
});

describe("redactSecretsInText", () => {
  it("masks known secret shapes and leaves other text alone", () => {
    const out = redactSecretsInText("key AKIAIOSFODNN7EXAMPLE and hello");
    expect(out).toContain("[REDACTED:aws_access_key]");
    expect(out).toContain("hello");
  });
});
