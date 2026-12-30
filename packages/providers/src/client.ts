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
  if (model.startsWith("gpt") || model.startsWith("o1") || model.startsWith("o3") || model.startsWith("o4")) {
    return "openai";
  }
  if (resolveAuth("openai-compatible")) return "openai-compatible";
  if (resolveAuth("openai")) return "openai";
  return "anthropic";
}

/** Unified chat+tools completion across Anthropic / OpenAI / OpenAI-compatible. */

// ─── Retry transient provider failures ──────────────────────────────────────
// 429 (rate limit) and 5xx are transient: retry with backoff, honoring the
// provider's Retry-After when present. Dogfooding Haunt on a free-tier
// gateway died on the first 429 — a long-running agent must pace, not crash.
// Non-retryable statuses return immediately for the caller's error handling.
const MAX_ATTEMPTS = 5;
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status !== 429 && res.status < 500) return res;
      if (attempt === MAX_ATTEMPTS - 1) return res;
      const retryAfter = Number(res.headers.get("retry-after"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 60_000)
        : Math.min(1000 * 2 ** attempt, 30_000) + Math.floor(Math.random() * 250);
      await res.text().catch(() => ""); // drain before retrying
      await new Promise((r) => setTimeout(r, delay));
    } catch (err) {
      lastErr = err;
      if (attempt === MAX_ATTEMPTS - 1) throw err;
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 30_000)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("fetch failed after retries");
}

export async function complete(
  req: CompletionRequest,
  opts: { provider?: ProviderId } = {}
): Promise<CompletionResult> {
  const provider = opts.provider ?? providerForModel(req.model);
  const auth = requireAuth(provider);
  const model = req.model || defaultModelFor(provider);

  if (provider === "anthropic") {
    return completeAnthropic(auth, { ...req, model });
  }
  return completeOpenAICompat(auth, { ...req, model }, provider);
}

async function completeAnthropic(
  auth: StoredAuth,
  req: CompletionRequest
): Promise<CompletionResult> {
  const messages = toAnthropicMessages(req.messages);
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens ?? 8192,
    messages,
  };
  if (req.system) body.system = req.system;
  if (req.tools?.length) {
    body.tools = req.tools.map(toAnthropicTool);
  }

  const res = await fetchWithRetry("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": auth.apiKey!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as any;
  const toolCalls: ToolCall[] = [];
  const textParts: string[] = [];
  for (const block of data.content ?? []) {
    if (block.type === "text") textParts.push(block.text);
    if (block.type === "tool_use") {
      toolCalls.push({
        id: block.id,
        name: block.name,
        arguments: block.input ?? {},
      });
    }
  }

  return {
    provider: "anthropic",
    model: data.model ?? req.model,
    usage: {
      inputTokens: data.usage?.input_tokens ?? 0,
      outputTokens: data.usage?.output_tokens ?? 0,
    },
    message: {
      role: "assistant",
      content: textParts.join("") || null,
      toolCalls: toolCalls.length ? toolCalls : undefined,
    },
  };
}

async function completeOpenAICompat(
  auth: StoredAuth,
  req: CompletionRequest,
  provider: ProviderId
): Promise<CompletionResult> {
  const baseUrl = (
    auth.baseUrl ??
    (provider === "openai" ? "https://api.openai.com/v1" : "http://localhost:11434/v1")
  ).replace(/\/$/, "");
  const url = baseUrl.endsWith("/v1")
    ? `${baseUrl}/chat/completions`
    : `${baseUrl}/v1/chat/completions`;

  const messages = toOpenAIMessages(req.messages, req.system);
  const body: Record<string, unknown> = {
    model: req.model,
    messages,
    max_tokens: req.maxTokens ?? 8192,
  };
  if (req.tools?.length) {
    body.tools = req.tools.map(toOpenAITool);
  }

  // Gateway-required extra headers go first so they can never override
  // the content type or the credential below.
  const headers: Record<string, string> = { ...(auth.extraHeaders ?? {}) };
  headers["Content-Type"] = "application/json";
  if (auth.apiKey) headers.Authorization = `Bearer ${auth.apiKey}`;

  const res = await fetchWithRetry(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`${provider} ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as any;
  const choice = data.choices?.[0]?.message ?? {};
  const toolCalls: ToolCall[] | undefined = choice.tool_calls?.map((tc: any) => ({
    id: tc.id,
    name: tc.function?.name,
    arguments: safeJsonParse(tc.function?.arguments),
    ...(tc.extra_content !== undefined ? { extraContent: tc.extra_content } : {}),
  }));

  return {
    provider,
    model: data.model ?? req.model,
    usage: {
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    },
    message: {
      role: "assistant",
      content: choice.content ?? null,
      toolCalls: toolCalls?.length ? toolCalls : undefined,
    },
  };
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
      out.push({ role: "assistant", content: content.length ? content : m.content ?? "" });
      continue;
    }
    if (m.role === "tool") {
      // Anthropic wants tool_result blocks inside a user message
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
          ...(tc.extraContent !== undefined ? { extra_content: tc.extraContent } : {}),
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
