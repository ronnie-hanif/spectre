import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { ProviderRequest, ProviderResponse } from "./providers";

// ─── Types ────────────────────────────────────────────────────────────────────

export type VercelAuthMethod = "api-key" | "oidc";

export interface VercelGatewayCredential {
  method: VercelAuthMethod;
  apiKey?: string;          // AI_GATEWAY_API_KEY
  oidcToken?: string;       // VERCEL_OIDC_TOKEN — auto-fetched via CLI
  teamSlug?: string;        // for dashboard links and budget isolation
}

// Security-relevant per-request routing options
// These are the features that make Vercel Gateway uniquely valuable for Spectre
export interface VercelRouteOptions {
  // Only route to providers with zero data retention agreements with Vercel.
  // Critical for Spectre — code being scanned must not be retained by any provider.
  zeroDataRetention?: boolean;

  // Only route to providers that won't train on your prompts.
  // Relevant for Spectre because it sends actual user code to the LLM.
  disallowPromptTraining?: boolean;

  // Only route to HIPAA BAA-covered providers (Enterprise).
  hipaaCompliant?: boolean;

  // Automatic fallback: if primary model fails, try these in order.
  fallbackModels?: string[];

  // Budget cap in USD cents for this request (gateway enforces hard limit).
  maxSpendCents?: number;
}

// Gateway model format: "provider/model-name"
// e.g. "anthropic/claude-opus-4-6", "openai/gpt-5.4", "meta/llama-4-scout"
export type GatewayModelId = string;

// ─── Constants ────────────────────────────────────────────────────────────────

export const GATEWAY_BASE_URL = "https://ai-gateway.vercel.sh/v1";

// Well-known model IDs as of May 2026 — fetched dynamically in catalog()
export const KNOWN_GATEWAY_MODELS: GatewayModelId[] = [
  // Anthropic
  "anthropic/claude-opus-4-6",
  "anthropic/claude-sonnet-4-6",
  "anthropic/claude-haiku-4-5",
  // OpenAI
  "openai/gpt-5.4",
  "openai/gpt-4o",
  "openai/o3",
  "openai/o4-mini",
  // Google
  "google/gemini-2.5-pro",
  "google/gemini-2.0-flash",
  // Meta
  "meta/llama-4-maverick",
  "meta/llama-4-scout",
  // Mistral
  "mistral/mistral-large-latest",
  "mistral/codestral-latest",
  // xAI
  "xai/grok-3",
  // DeepSeek
  "deepseek/deepseek-r2",
];

// ─── Credential helpers ───────────────────────────────────────────────────────

export async function resolveVercelAuth(
  cred: VercelGatewayCredential
): Promise<string> {
  if (cred.method === "api-key" && cred.apiKey) {
    return cred.apiKey;
  }

  if (cred.method === "oidc") {
    // Try stored OIDC token first
    if (cred.oidcToken && !isOidcExpired(cred.oidcToken)) {
      return cred.oidcToken;
    }

    // Try pulling from environment (set by `vercel env pull`)
    const envToken = process.env.VERCEL_OIDC_TOKEN;
    if (envToken) return envToken;

    // Try reading from .env.local in the project dir
    const envLocal = tryReadEnvLocal("VERCEL_OIDC_TOKEN");
    if (envLocal) return envLocal;

    throw new Error(
      "OIDC token not available. Run `vercel env pull` to refresh, or use an API key instead."
    );
  }

  throw new Error("No valid Vercel AI Gateway credential found.");
}

function isOidcExpired(token: string): boolean {
  try {
    // JWT: decode payload to check exp
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString("utf-8")
    );
    // OIDC tokens are valid 12h — reject if < 5min remaining
    return payload.exp && Date.now() / 1000 > payload.exp - 300;
  } catch {
    return true; // Unparseable — treat as expired
  }
}

function tryReadEnvLocal(key: string): string | null {
  const candidates = [
    path.join(process.cwd(), ".env.local"),
    path.join(process.cwd(), ".env"),
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    const line = fs.readFileSync(p, "utf-8")
      .split("\n")
      .find((l) => l.startsWith(`${key}=`));
    if (line) return line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
  }
  return null;
}

// ─── Model catalog fetcher ────────────────────────────────────────────────────

export interface GatewayCatalogModel {
  id: GatewayModelId;
  provider: string;
  name: string;
  owned_by: string;
}

const CATALOG_CACHE_PATH = path.join(os.homedir(), ".spectre", "gateway-catalog.json");
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export async function fetchGatewayCatalog(
  authToken: string
): Promise<GatewayCatalogModel[]> {
  // Return cached catalog if fresh
  if (fs.existsSync(CATALOG_CACHE_PATH)) {
    try {
      const cached = JSON.parse(fs.readFileSync(CATALOG_CACHE_PATH, "utf-8"));
      if (Date.now() - cached.fetchedAt < CATALOG_TTL_MS) {
        return cached.models;
      }
    } catch {}
  }

  const res = await fetch(`${GATEWAY_BASE_URL}/models`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });

  if (!res.ok) {
    // Fall back to known models list
    return KNOWN_GATEWAY_MODELS.map((id) => ({
      id,
      provider: id.split("/")[0],
      name: id.split("/")[1],
      owned_by: id.split("/")[0],
    }));
  }

  const data = await res.json();
  const models: GatewayCatalogModel[] = (data.data ?? []).map((m: any) => ({
    id: m.id as GatewayModelId,
    provider: (m.id as string).split("/")[0],
    name: (m.id as string).split("/").slice(1).join("/"),
    owned_by: m.owned_by ?? (m.id as string).split("/")[0],
  }));

  // Cache it
  fs.mkdirSync(path.dirname(CATALOG_CACHE_PATH), { recursive: true });
  fs.writeFileSync(CATALOG_CACHE_PATH, JSON.stringify({ models, fetchedAt: Date.now() }, null, 2));

  return models;
}

// ─── Main adapter ─────────────────────────────────────────────────────────────

export class VercelGatewayAdapter {

  async call(
    cred: VercelGatewayCredential,
    req: ProviderRequest,
    routeOpts: VercelRouteOptions = {}
  ): Promise<ProviderResponse> {
    const authToken = await resolveVercelAuth(cred);
    const model = req.model ?? "anthropic/claude-sonnet-4-6";

    const messages: Array<{ role: string; content: string }> = [];
    if (req.systemPrompt) {
      messages.push({ role: "system", content: req.systemPrompt });
    }
    messages.push({ role: "user", content: req.prompt });

    // Build request body
    // Vercel AI Gateway extends the OpenAI Chat Completions spec with
    // security-relevant routing parameters passed in the request body.
    const body: Record<string, unknown> = {
      model,
      messages,
      max_tokens: req.maxTokens ?? 4096,
    };

    // ── Security routing flags ────────────────────────────────────────────
    // These are the key value-adds for Spectre — route only to providers
    // that meet our security requirements for handling user code.

    if (routeOpts.zeroDataRetention) {
      body.vercel = { ...(body.vercel as object ?? {}), zeroDataRetention: true };
    }
    if (routeOpts.disallowPromptTraining) {
      body.vercel = { ...(body.vercel as object ?? {}), disallowPromptTraining: true };
    }
    if (routeOpts.hipaaCompliant) {
      body.vercel = { ...(body.vercel as object ?? {}), hipaa: true };
    }

    // ── Fallback chain ────────────────────────────────────────────────────
    // If the primary model fails, the gateway automatically tries the next.
    // Spectre uses this to keep sessions alive during provider outages.
    if (routeOpts.fallbackModels && routeOpts.fallbackModels.length > 0) {
      body.vercel = {
        ...(body.vercel as object ?? {}),
        fallbackModels: routeOpts.fallbackModels,
      };
    }

    // ── Budget enforcement ────────────────────────────────────────────────
    if (routeOpts.maxSpendCents) {
      body.vercel = {
        ...(body.vercel as object ?? {}),
        maxSpendCents: routeOpts.maxSpendCents,
      };
    }

    const start = Date.now();
    const res = await fetch(`${GATEWAY_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
        // Pass team context for dashboard attribution
        ...(cred.teamSlug ? { "x-vercel-team": cred.teamSlug } : {}),
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      let hint = "";
      if (res.status === 401) hint = " — check your AI_GATEWAY_API_KEY or run `vercel env pull`";
      if (res.status === 404) hint = ` — model "${model}" not found in gateway catalog`;
      if (res.status === 402) hint = " — gateway budget exceeded";
      throw new Error(`Vercel AI Gateway ${res.status}${hint}: ${errText}`);
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content ?? "";
    const usage = data.usage ?? {};

    return {
      content,
      model: data.model ?? model,
      inputTokens: usage.prompt_tokens ?? 0,
      outputTokens: usage.completion_tokens ?? 0,
      provider: "vercel-gateway",
    };
  }

  // ── Streaming variant ─────────────────────────────────────────────────────
  // Streams tokens as they arrive — used in interactive sessions where
  // the user is watching the agent generate code in real time.

  async *stream(
    cred: VercelGatewayCredential,
    req: ProviderRequest,
    routeOpts: VercelRouteOptions = {}
  ): AsyncGenerator<string> {
    const authToken = await resolveVercelAuth(cred);
    const model = req.model ?? "anthropic/claude-sonnet-4-6";

    const messages: Array<{ role: string; content: string }> = [];
    if (req.systemPrompt) messages.push({ role: "system", content: req.systemPrompt });
    messages.push({ role: "user", content: req.prompt });

    const body: Record<string, unknown> = {
      model, messages,
      max_tokens: req.maxTokens ?? 4096,
      stream: true,
    };

    if (routeOpts.zeroDataRetention || routeOpts.disallowPromptTraining) {
      body.vercel = {
        zeroDataRetention: routeOpts.zeroDataRetention ?? false,
        disallowPromptTraining: routeOpts.disallowPromptTraining ?? false,
      };
    }

    const res = await fetch(`${GATEWAY_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) throw new Error(`Vercel AI Gateway stream ${res.status}: ${await res.text()}`);

    const reader = res.body?.getReader();
    if (!reader) return;

    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (data === "[DONE]") return;
        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch {}
      }
    }
  }
}
