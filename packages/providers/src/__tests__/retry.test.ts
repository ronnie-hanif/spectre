import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { complete } from "../client";

// Dogfood regression (Dec 23, 2026): a single 429 from a free-tier gateway
// killed an entire Haunt run. Transient statuses must be retried with
// backoff; non-retryable ones must surface immediately.

function resp(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

const OK_BODY = {
  model: "openai/gpt-oss-120b",
  choices: [{ message: { role: "assistant", content: "hello" } }],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
};

describe("complete() retry behavior", () => {
  beforeEach(() => {
    process.env.SPECTRE_BASE_URL = "https://api.groq.com/openai/v1";
    process.env.SPECTRE_API_KEY = "test-key";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SPECTRE_BASE_URL;
    delete process.env.SPECTRE_API_KEY;
  });

  it("retries a 429 (honoring Retry-After) and then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(resp(429, { error: "slow down" }, { "retry-after": "0" }))
      .mockResolvedValueOnce(resp(200, OK_BODY));
    vi.stubGlobal("fetch", fetchMock);
    const out = await complete(
      { model: "openai/gpt-oss-120b", messages: [{ role: "user", content: "hi" }] },
      { provider: "openai-compatible" }
    );
    expect(out.message.content).toBe("hello");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 401", async () => {
    const fetchMock = vi.fn().mockResolvedValue(resp(401, { error: "bad key" }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      complete(
        { model: "openai/gpt-oss-120b", messages: [{ role: "user", content: "hi" }] },
        { provider: "openai-compatible" }
      )
    ).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
