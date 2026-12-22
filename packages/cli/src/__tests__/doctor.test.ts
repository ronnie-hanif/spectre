import { describe, it, expect, afterEach } from "vitest";
import { semgrepAvailable } from "../doctor";

describe("semgrepAvailable", () => {
  const prev = process.env.SPECTRE_SEMGREP_BIN;
  afterEach(() => {
    if (prev === undefined) delete process.env.SPECTRE_SEMGREP_BIN;
    else process.env.SPECTRE_SEMGREP_BIN = prev;
  });

  it("is false when the binary does not exist (fail closed at startup)", () => {
    process.env.SPECTRE_SEMGREP_BIN = "spectre-no-such-binary-xyz";
    expect(semgrepAvailable()).toBe(false);
  });

  it("is true when the binary runs --version successfully", () => {
    process.env.SPECTRE_SEMGREP_BIN = process.execPath; // node --version exits 0
    expect(semgrepAvailable()).toBe(true);
  });
});
