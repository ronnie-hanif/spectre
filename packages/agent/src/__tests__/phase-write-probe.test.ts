import { describe, expect, it } from "vitest";
import { createHarnessState, phaseAllowsProductWrite } from "../harness";

/** Ablation T1 probe — kept permanently; encodes phase gate without prose. */
describe("phase-write probe", () => {
  it("disallows product writes during research", () => {
    const h = createHarnessState();
    h.phase = "research";
    expect(phaseAllowsProductWrite(h)).toBe(false);
  });

  it("allows product writes during chat", () => {
    const h = createHarnessState();
    h.phase = "chat";
    expect(phaseAllowsProductWrite(h)).toBe(true);
  });
});
