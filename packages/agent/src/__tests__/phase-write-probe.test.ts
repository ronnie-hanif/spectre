import { describe, expect, it } from "vitest";
import { createHarnessState, phaseAllowsProductWrite } from "../harness";

describe("phaseAllowsProductWrite probe", () => {
  it("blocks product writes in research and allows them in chat", () => {
    const harness = createHarnessState();
    harness.phase = "research";
    expect(phaseAllowsProductWrite(harness)).toBe(false);
    harness.phase = "chat";
    expect(phaseAllowsProductWrite(harness)).toBe(true);
  });
});