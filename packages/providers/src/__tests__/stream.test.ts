import { describe, expect, it, vi, afterEach } from "vitest";

/**
 * Lightweight SSE framing tests via a local helper mirrored from client.ts
 * behavior — validates chunk splitting without hitting the network.
 */
async function* readSse(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<{ event?: string; data: any }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        let event: string | undefined;
        const dataLines: string[] = [];
        for (const rawLine of part.split("\n")) {
          const line = rawLine.replace(/\r$/, "");
          if (!line || line.startsWith(":")) continue;
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        if (!dataLines.length) continue;
        const raw = dataLines.join("\n");
        if (raw === "[DONE]") {
          yield { event, data: "[DONE]" };
          continue;
        }
        try {
          yield { event, data: JSON.parse(raw) };
        } catch {
          yield { event, data: raw };
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function streamFrom(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe("SSE framing", () => {
  it("parses anthropic-style event frames", async () => {
    const raw =
      'event: content_block_delta\n' +
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n' +
      'event: message_stop\n' +
      'data: {"type":"message_stop"}\n\n';
    const events = [];
    for await (const ev of readSse(streamFrom(raw))) events.push(ev);
    expect(events).toHaveLength(2);
    expect(events[0]!.event).toBe("content_block_delta");
    expect(events[0]!.data.delta.text).toBe("Hi");
  });

  it("parses openai-style data-only frames and [DONE]", async () => {
    const raw =
      'data: {"choices":[{"delta":{"content":"Yo"}}]}\n\n' +
      "data: [DONE]\n\n";
    const events = [];
    for await (const ev of readSse(streamFrom(raw))) events.push(ev);
    expect(events[0]!.data.choices[0].delta.content).toBe("Yo");
    expect(events[1]!.data).toBe("[DONE]");
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
