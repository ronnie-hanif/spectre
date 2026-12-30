import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { complete } from "../client";

// RSI round 1 regression (Dec 29, 2026): OpenCode Go rejects chat
// requests that lack an x-opencode-session header (400 MissingSessionID).
// Gateways with required routing headers are configured through
// SPECTRE_EXTRA_HEADERS; the client must send them, and must never let
// them override Content-Type or the Authorization credential.

function resp(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

const OK_BODY = {
  model: "deepseek-v4-pro",
  choices: [{ message: { role: "assistant", content: "ok" } }],
  usage: { prompt_tokens: 5, completion_tokens: 2 },
};

describe("openai-compatible SPECTRE_EXTRA_HEADERS", () => {
  beforeEach(() => {
    process.env.SPECTRE_BASE_URL = "https://opencode.ai/zen/go/v1";
    process.env.SPECTRE_API_KEY = "test-key";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SPECTRE_BASE_URL;
    delete process.env.SPECTRE_API_KEY;
    delete process.env.SPECTRE_EXTRA_HEADERS;
  });

  it("sends configured extra headers (e.g. x-opencode-session)", async () => {
    process.env.SPECTRE_EXTRA_HEADERS = JSON.stringify({
      "x-opencode-session": "ses_test_1",
    });
    const fetchMock = vi.fn().mockResolvedValue(resp(200, OK_BODY));
    vi.stubGlobal("fetch", fetchMock);
    await complete(
      { model: "deepseek-v4-pro", messages: [{ role: "user", content: "hi" }] },
      { provider: "openai-compatible" }
    );
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["x-opencode-session"]).toBe("ses_test_1");
    expect(headers.Authorization).toBe("Bearer test-key");
  });

  it("extra headers cannot override Authorization or Content-Type", async () => {
    process.env.SPECTRE_EXTRA_HEADERS = JSON.stringify({
      Authorization: "Bearer evil",
      "Content-Type": "text/plain",
    });
    const fetchMock = vi.fn().mockResolvedValue(resp(200, OK_BODY));
    vi.stubGlobal("fetch", fetchMock);
    await complete(
      { model: "deepseek-v4-pro", messages: [{ role: "user", content: "hi" }] },
      { provider: "openai-compatible" }
    );
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-key");
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("malformed SPECTRE_EXTRA_HEADERS is ignored, request still succeeds", async () => {
    process.env.SPECTRE_EXTRA_HEADERS = "{not json";
    const fetchMock = vi.fn().mockResolvedValue(resp(200, OK_BODY));
    vi.stubGlobal("fetch", fetchMock);
    const out = await complete(
      { model: "deepseek-v4-pro", messages: [{ role: "user", content: "hi" }] },
      { provider: "openai-compatible" }
    );
    expect(out.message.content).toBe("ok");
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers).not.toHaveProperty("x-opencode-session");
  });
});
