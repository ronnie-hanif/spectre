import type {
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  ProviderId,
  ToolCall,
  ToolDefinition,
} from "@spectre-agent/shared";
import { resolveAuth, type StoredAuth } from "./auth";
import { defaultModelFor } from "./catalog";

export interface StreamHandlers {
  /** Called for each assistant text token/chunk. */
  onText?: (chunk: string) => void;
  /** Called once when the first text or tool-call signal arrives. */
  onFirstEvent?: () => void;
  signal?: AbortSignal;
}

export interface CompleteOptions {
  provider?: ProviderId;
  signal?: AbortSignal;
}

function requireAuth(provider: ProviderId): StoredAuth {
  const auth = resolveAuth(provider);
  if (!auth) {
    throw new Error(
      `No credentials for ${provider}. Run /connect or set the provider API key env var.`
    );
  }
  if (provider !== "openai-compatible" && !auth.apiKey) {
    throw new Error(`Missing API key for ${provider}. Run /connect.`);
  }
  return auth;
}

function providerForModel(model: string, hint?: ProviderId): ProviderId {
  if (hint) return hint;
  if (model.startsWith("claude") || model.startsWith("anthropic/")) {
    if (model.includes("/") && resolveAuth("openai-compatible")) return "openai-compatible";
    return "anthropic";
  }
  if (
    model.startsWith("gpt") ||
    model.startsWith("o1") ||
    model.startsWith("o3") ||
    model.startsWith("o4")
  ) {
    return "openai";
  }
  if (resolveAuth("openai-compatible")) return "openai-compatible";
  if (resolveAuth("openai")) return "openai";
  return "anthropic";
}

/** Unified chat+tools completion across Anthropic / OpenAI / OpenAI-compatible. */
export async function complete(
  req: CompletionRequest,
  opts: CompleteOptions = {}
): Promise<CompletionResult> {
  return completeStream(req, { provider: opts.provider, signal: opts.signal });
}

/**
 * Stream a completion. Text chunks fire `onText`; the resolved value is the
 * full assembled message (including tool calls) — same shape as before.
 */
export async function completeStream(
  req: CompletionRequest,
  opts: CompleteOptions & StreamHandlers = {}
): Promise<CompletionResult> {
  const provider = opts.provider ?? providerForModel(req.model);
  const auth = requireAuth(provider);
  const model = req.model || defaultModelFor(provider);
  const next = { ...req, model };

  if (provider === "anthropic") {
    return streamAnthropic(auth, next, opts);
  }
  return streamOpenAICompat(auth, next, provider, opts);
}

async function streamAnthropic(
  auth: StoredAuth,
  req: CompletionRequest,
  handlers: StreamHandlers
): Promise<CompletionResult> {
  const messages = toAnthropicMessages(req.messages);
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens ?? 8192,
    messages,
    stream: true,
  };
  if (req.system) body.system = req.system;
  if (req.tools?.length) body.tools = req.tools.map(toAnthropicTool);

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": auth.apiKey!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    signal: handlers.signal,
  });
  if (!res.ok) {
    throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
  }
  if (!res.body) {
    throw new Error("Anthropic stream: empty body");
  }

  let model = req.model;
  let inputTokens = 0;
  let outputTokens = 0;
  const textParts: string[] = [];
  const toolCalls: ToolCall[] = [];
  let currentTool: { id: string; name: string; json: string } | null = null;
  let first = false;

  const markFirst = () => {
    if (!first) {
      first = true;
      handlers.onFirstEvent?.();
    }
  };

  for await (const event of readSse(res.body)) {
    if (event.event === "message_start") {
      const msg = event.data?.message;
      if (msg?.model) model = msg.model;
      inputTokens = msg?.usage?.input_tokens ?? inputTokens;
      continue;
    }
    if (event.event === "content_block_start") {
      const block = event.data?.content_block;
      if (block?.type === "tool_use") {
        markFirst();
        currentTool = { id: block.id, name: block.name, json: "" };
      }
      continue;
    }
    if (event.event === "content_block_delta") {
      const delta = event.data?.delta;
      if (delta?.type === "text_delta" && typeof delta.text === "string") {
        markFirst();
        textParts.push(delta.text);
        handlers.onText?.(delta.text);
      } else if (delta?.type === "input_json_delta" && currentTool) {
        currentTool.json += delta.partial_json ?? "";
      }
      continue;
    }
    if (event.event === "content_block_stop") {
      if (currentTool) {
        toolCalls.push({
          id: currentTool.id,
          name: currentTool.name,
          arguments: safeJsonParse(currentTool.json),
        });
        currentTool = null;
      }
      continue;
    }
    if (event.event === "message_delta") {
      outputTokens = event.data?.usage?.output_tokens ?? outputTokens;
      continue;
    }
  }

  return {
    provider: "anthropic",
    model,
    usage: { inputTokens, outputTokens },
    message: {
      role: "assistant",
      content: textParts.join("") || null,
      toolCalls: toolCalls.length ? toolCalls : undefined,
    },
  };
}

async function streamOpenAICompat(
  auth: StoredAuth,
  req: CompletionRequest,
  provider: ProviderId,
  handlers: StreamHandlers
): Promise<CompletionResult> {
  const baseUrl = (
    auth.baseUrl ??
    (provider === "openai" ? "https://api.openai.com/v1" : "http://localhost:11434/v1")
  ).replace(/\/$/, "");
  const url = baseUrl.endsWith("/v1")
    ? `${baseUrl}/chat/completions`
    : `${baseUrl}/v1/chat/completions`;

  const body: Record<string, unknown> = {
    model: req.model,
    messages: toOpenAIMessages(req.messages, req.system),
    max_tokens: req.maxTokens ?? 8192,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (req.tools?.length) body.tools = req.tools.map(toOpenAITool);

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth.apiKey) headers.Authorization = `Bearer ${auth.apiKey}`;

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: handlers.signal,
  });
  if (!res.ok) {
    throw new Error(`${provider} ${res.status}: ${await res.text()}`);
  }
  if (!res.body) {
    throw new Error(`${provider} stream: empty body`);
  }

  let model = req.model;
  let inputTokens = 0;
  let outputTokens = 0;
  const textParts: string[] = [];
  const toolAcc = new Map<
    number,
    { id: string; name: string; arguments: string }
  >();
  let first = false;

  const markFirst = () => {
    if (!first) {
      first = true;
      handlers.onFirstEvent?.();
    }
  };

  for await (const event of readSse(res.body)) {
    const data = event.data;
    if (!data || data === "[DONE]") continue;
    if (data.model) model = data.model;
    if (data.usage) {
      inputTokens = data.usage.prompt_tokens ?? inputTokens;
      outputTokens = data.usage.completion_tokens ?? outputTokens;
    }
    const choice = data.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    if (typeof delta.content === "string" && delta.content) {
      markFirst();
      textParts.push(delta.content);
      handlers.onText?.(delta.content);
    }
    if (Array.isArray(delta.tool_calls)) {
      markFirst();
      for (const tc of delta.tool_calls) {
        const idx = typeof tc.index === "number" ? tc.index : 0;
        const cur = toolAcc.get(idx) ?? { id: "", name: "", arguments: "" };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name = tc.function.name;
        if (typeof tc.function?.arguments === "string") {
          cur.arguments += tc.function.arguments;
        }
        toolAcc.set(idx, cur);
      }
    }
  }

  const toolCalls: ToolCall[] = [...toolAcc.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, tc]) => ({
      id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      name: tc.name,
      arguments: safeJsonParse(tc.arguments),
    }))
    .filter((tc) => tc.name);

  return {
    provider,
    model,
    usage: { inputTokens, outputTokens },
    message: {
      role: "assistant",
      content: textParts.join("") || null,
      toolCalls: toolCalls.length ? toolCalls : undefined,
    },
  };
}

interface SseEvent {
  event?: string;
  data: any;
}

async function* readSse(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<SseEvent> {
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
        const parsed = parseSseChunk(part);
        if (parsed) yield parsed;
      }
    }
    if (buffer.trim()) {
      const parsed = parseSseChunk(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

function parseSseChunk(chunk: string): SseEvent | null {
  let event: string | undefined;
  const dataLines: string[] = [];
  for (const rawLine of chunk.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
      continue;
    }
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (!dataLines.length) return null;
  const raw = dataLines.join("\n");
  if (raw === "[DONE]") return { event, data: "[DONE]" };
  try {
    return { event, data: JSON.parse(raw) };
  } catch {
    return { event, data: raw };
  }
}

function safeJsonParse(raw: unknown): Record<string, unknown> {
  if (typeof raw === "object" && raw !== null) return raw as Record<string, unknown>;
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

function toAnthropicTool(tool: ToolDefinition) {
  return {
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  };
}

function toOpenAITool(tool: ToolDefinition) {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}

function toAnthropicMessages(messages: ChatMessage[]): any[] {
  const out: any[] = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "user") {
      out.push({ role: "user", content: m.content ?? "" });
      continue;
    }
    if (m.role === "assistant") {
      const content: any[] = [];
      if (m.content) content.push({ type: "text", text: m.content });
      for (const tc of m.toolCalls ?? []) {
        content.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      out.push({
        role: "assistant",
        content: content.length ? content : m.content ?? "",
      });
      continue;
    }
    if (m.role === "tool") {
      const last = out[out.length - 1];
      const block = {
        type: "tool_result",
        tool_use_id: m.toolCallId,
        content: m.content ?? "",
      };
      if (last?.role === "user" && Array.isArray(last.content)) {
        last.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
    }
  }
  return out;
}

function toOpenAIMessages(messages: ChatMessage[], system?: string): any[] {
  const out: any[] = [];
  if (system) out.push({ role: "system", content: system });
  for (const m of messages) {
    if (m.role === "system") {
      out.push({ role: "system", content: m.content ?? "" });
    } else if (m.role === "user") {
      out.push({ role: "user", content: m.content ?? "" });
    } else if (m.role === "assistant") {
      const msg: any = { role: "assistant", content: m.content };
      if (m.toolCalls?.length) {
        msg.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments ?? {}),
          },
        }));
      }
      out.push(msg);
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: m.toolCallId,
        content: m.content ?? "",
      });
    }
  }
  return out;
}
