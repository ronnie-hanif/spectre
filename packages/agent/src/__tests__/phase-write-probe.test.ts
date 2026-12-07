import { describe, expect, it } from "vitest";
import { createHarnessState, phaseAllowsProductWrite } from "../harness";

describe("phaseAllowsProductWrite", () => {
  it("is false in research and true in chat", () => {
    const h = createHarnessState();
    h.phase = "research";
    expect(phaseAllowsProductWrite(h)).toBe(false);
    h.phase = "chat";
    expect(phaseAllowsProductWrite(h)).toBe(true);
  });
});