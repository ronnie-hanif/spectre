import { describe, expect, it } from "vitest";
import {
  printBanner,
  printHelp,
  printLogo,
  printPhase,
  printToolStart,
  spectrePromptText,
  statusDot,
  theme,
  userPromptText,
} from "../ui";

describe("terminal UI", () => {
  it("renders logo, banner, help, and prompts without throwing", () => {
    expect(() => printLogo()).not.toThrow();
    expect(() =>
      printBanner({
        projectDir: "/tmp/demo",
        model: "gpt-4o",
        provider: "openai",
        preset: "balanced",
        skipLogo: true,
        harness: "phase=chat",
        runId: "run-test",
      })
    ).not.toThrow();
    expect(() => printHelp()).not.toThrow();
    expect(() => printPhase("phase → research")).not.toThrow();
    expect(() => printToolStart("bash", "ls -la")).not.toThrow();
  });

  it("uses status dots and themed prompts", () => {
    expect(statusDot("ok")).toContain("●");
    expect(statusDot("idle")).toContain("·");
    expect(userPromptText()).toMatch(/you/);
    expect(spectrePromptText()).toMatch(/spectre/);
    expect(theme.brand("x")).toContain("x");
  });
});
