import { describe, expect, it } from "vitest";
import { createHarnessState, phaseAllowsProductWrite } from "../harness";

describe("phase write probe", () => {
  it("blocks product writes in research, allows in chat", () => {
    const h = createHarnessState();
    h.phase = "research";
    expect(phaseAllowsProductWrite(h)).toBe(false);
    h.phase = "chat";
    expect(phaseAllowsProductWrite(h)).toBe(true);
  });
});