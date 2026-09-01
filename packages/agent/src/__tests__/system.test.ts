import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "../system";
import { createHarnessState } from "../harness";

describe("buildSystemPrompt", () => {
  it("includes session identity so the model can answer meta questions", () => {
    const prompt = buildSystemPrompt("/tmp/demo", createHarnessState(), {
      model: "claude-sonnet-5",
      provider: "anthropic",
      preset: "balanced",
    });
    expect(prompt).toContain("model: claude-sonnet-5");
    expect(prompt).toContain("provider: anthropic");
    expect(prompt).toContain("preset: balanced");
    expect(prompt).toMatch(/Answer identity questions from it/i);
    expect(prompt).toMatch(/Do not claim you lack visibility/i);
  });

  it("asks for teammate-style communication without status theater", () => {
    const prompt = buildSystemPrompt("/tmp/demo");
    expect(prompt).toMatch(/Talk like a sharp teammate/i);
    expect(prompt).toMatch(/no "this wasn't a coding task"/i);
    expect(prompt).toMatch(/do not verbally re-confirm/i);
  });
});
