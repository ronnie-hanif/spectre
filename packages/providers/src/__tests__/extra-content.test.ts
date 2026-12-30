import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { complete } from "../client";

// RSI round 1 regression (Dec 26, 2026): Gemini 3.x attaches
// extra_content.google.thought_signature to every tool call and rejects
// the next turn (400) unless it is echoed back in the functionCall parts.
// The OpenAI-compatible client used to drop it when parsing, which made
// every multi-round tool conversation against Gemini 3.x fail on round 2.
// Provider-opaque extras must round-trip verbatim.

function resp(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

const SIGNATURE = { google: { thought_signature: "sig-abc-123" } };

const ROUND1_BODY = {
  model: "gemini-3.8-flash",
  choices: [
    {
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_1",
            type: "function",
            function: { name: "read", arguments: "{\"path\":\"a.ts\"}" },
            extra_content: SIGNATURE,
          },
        ],
      },
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
};

const ROUND2_BODY = {
  model: "gemini-3.8-flash",
  choices: [{ message: { role: "assistant", content: "the file says hi" } }],
  usage: { prompt_tokens: 20, completion_tokens: 7 },
};

describe("openai-compatible extra_content round-trip", () => {
  beforeEach(() => {
    process.env.SPECTRE_BASE_URL =
      "https://generativelanguage.googleapis.com/v1beta/openai";
    process.env.SPECTRE_API_KEY = "test-key";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SPECTRE_BASE_URL;
    delete process.env.SPECTRE_API_KEY;
  });

  it("preserves extra_content on parsed tool calls and echoes it on the next turn", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(resp(200, ROUND1_BODY))
      .mockResolvedValueOnce(resp(200, ROUND2_BODY));
    vi.stubGlobal("fetch", fetchMock);

    const first = await complete(
      {
        model: "gemini-3.8-flash",
        messages: [{ role: "user", content: "read a.ts" }],
        tools: [
          {
            name: "read",
            description: "Read a file",
            parameters: { type: "object", properties: { path: { type: "string" } } },
          },
        ],
      },
      { provider: "openai-compatible" }
    );
    expect(first.message.toolCalls?.[0]?.extraContent).toEqual(SIGNATURE);

    const second = await complete(
      {
        model: "gemini-3.8-flash",
        messages: [
          { role: "user", content: "read a.ts" },
          first.message,
          { role: "tool", toolCallId: "call_1", content: "hi" },
        ],
      },
      { provider: "openai-compatible" }
    );
    expect(second.message.content).toBe("the file says hi");

    const sentBody = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    const assistantMsg = sentBody.messages.find((m: any) => m.role === "assistant");
    expect(assistantMsg.tool_calls[0].extra_content).toEqual(SIGNATURE);
  });

  it("omits extra_content entirely when the provider sent none", async () => {
    const plainBody = {
      model: "openai/gpt-oss-120b",
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_9",
                type: "function",
                function: { name: "read", arguments: "{\"path\":\"b.ts\"}" },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(resp(200, plainBody))
      .mockResolvedValueOnce(resp(200, ROUND2_BODY));
    vi.stubGlobal("fetch", fetchMock);

    const first = await complete(
      { model: "openai/gpt-oss-120b", messages: [{ role: "user", content: "read b.ts" }] },
      { provider: "openai-compatible" }
    );
    expect(first.message.toolCalls?.[0]).not.toHaveProperty("extraContent");

    await complete(
      {
        model: "openai/gpt-oss-120b",
        messages: [
          { role: "user", content: "read b.ts" },
          first.message,
          { role: "tool", toolCallId: "call_9", content: "ok" },
        ],
      },
      { provider: "openai-compatible" }
    );
    const sentBody = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    const assistantMsg = sentBody.messages.find((m: any) => m.role === "assistant");
    expect(assistantMsg.tool_calls[0]).not.toHaveProperty("extra_content");
  });
});
