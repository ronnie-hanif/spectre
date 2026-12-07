import { describe, expect, it } from "vitest";
import { createHarnessState, phaseAllowsProductWrite } from "../harness";

describe("phaseAllowsProductWrite probe", () => {
  it("is false in research and true in chat", () => {
    const harness = createHarnessState();
    harness.phase = "research";
    expect(phaseAllowsProductWrite(harness)).toBe(false);
    harness.phase = "chat";
    expect(phaseAllowsProductWrite(harness)).toBe(true);
  });
});