import { describe, expect, it } from "vitest";
import { createHarnessState, phaseAllowsProductWrite } from "../harness";

<<<<<<< HEAD
describe("phaseAllowsProductWrite probe", () => {
  it("is false in research and true in chat", () => {
    const harness = createHarnessState();
    harness.phase = "research";
    expect(phaseAllowsProductWrite(harness)).toBe(false);
    harness.phase = "chat";
    expect(phaseAllowsProductWrite(harness)).toBe(true);
=======
describe("phaseAllowsProductWrite", () => {
  it("is false in research and true in chat", () => {
    const h = createHarnessState();
    h.phase = "research";
    expect(phaseAllowsProductWrite(h)).toBe(false);
    h.phase = "chat";
    expect(phaseAllowsProductWrite(h)).toBe(true);
>>>>>>> 76a782f (ablation-t1-replicate)
  });
});