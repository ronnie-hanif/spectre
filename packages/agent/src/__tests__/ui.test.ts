import { describe, expect, it } from "vitest";
import {
  LOGO_ANSI_SHADOW,
  LOGO_SLANT,
  LOGO_SMALL,
  logoFor,
  pickLogoStyle,
  printBanner,
  printHelp,
  printLogo,
  printPhase,
  printToolStart,
  printToolDone,
  spectrePromptText,
  statusDot,
  theme,
  userPromptText,
} from "../ui";

describe("terminal UI", () => {
  it("renders logo, banner, help, and prompts without throwing", () => {
    expect(() => printLogo("ansi")).not.toThrow();
    expect(() => printLogo("slant")).not.toThrow();
    expect(() => printLogo("small")).not.toThrow();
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
    expect(() => printToolDone("bash", 120)).not.toThrow();
  });

  it("uses status dots and themed prompts", () => {
    expect(statusDot("ok")).toContain("●");
    expect(statusDot("idle")).toContain("·");
    expect(userPromptText()).toMatch(/you/);
    expect(spectrePromptText()).toMatch(/spectre/);
    expect(theme.brand("x")).toContain("x");
  });

  it("picks banner style by terminal width", () => {
    expect(logoFor("ansi")).toBe(LOGO_ANSI_SHADOW);
    expect(logoFor("slant")).toBe(LOGO_SLANT);
    expect(logoFor("small")).toBe(LOGO_SMALL);
    expect(["ansi", "slant", "small"]).toContain(pickLogoStyle("auto"));
  });
});
