import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { estimateCostUsd, defaultModelFor } from "../catalog";
import { saveAuth, resolveAuth, removeAuth, listAuth } from "../auth";

const tmpDirs: string[] = [];

describe("catalog", () => {
  it("estimates sonnet cost", () => {
    const usd = estimateCostUsd("claude-sonnet-4-20250514", 1_000_000, 1_000_000);
    expect(usd).toBeCloseTo(18, 5);
  });

  it("defaults anthropic model", () => {
    expect(defaultModelFor("anthropic")).toContain("claude");
  });
});

describe("auth store", () => {
  afterEach(() => {
    removeAuth("openai");
    for (const d of tmpDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    tmpDirs.length = 0;
  });

  it("saves and resolves openai key", () => {
    saveAuth({ provider: "openai", apiKey: "sk-test-key-for-unit" });
    const auth = resolveAuth("openai");
    expect(auth?.apiKey).toBe("sk-test-key-for-unit");
    expect(listAuth().some((a) => a.provider === "openai")).toBe(true);
    removeAuth("openai");
  });
});
