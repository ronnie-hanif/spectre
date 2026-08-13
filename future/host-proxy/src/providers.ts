import { ProviderCredential, ProviderName } from "./credentials";
import { ProviderRequest, ProviderResponse } from "../../shared/src/types";
import {
  VercelGatewayAdapter,
  VercelGatewayCredential,
  VercelRouteOptions,
  KNOWN_GATEWAY_MODELS,
  GATEWAY_BASE_URL,
} from "./vercel-gateway";

// Re-export so consumers don't need to import from shared directly
export { ProviderRequest, ProviderResponse };

// ─── Provider config ──────────────────────────────────────────────────────────

export interface ProviderConfig {
  name: ProviderName;
  displayName: string;
  defaultModel: string;
  models: string[];
  baseUrl: string;
  supportsOAuth: boolean;
  supportsBYOK: boolean;
  supportsLocal: boolean;
  supportsOIDC?: boolean;
}

export const PROVIDER_CONFIGS: Record<ProviderName, ProviderConfig> = {
  anthropic: {
    name: "anthropic", displayName: "Anthropic",
    defaultModel: "claude-sonnet-4-20250514",
    models: ["claude-opus-4-20250514", "claude-sonnet-4-20250514", "claude-haiku-4-5-20251001"],
    baseUrl: "https://api.anthropic.com",
    supportsOAuth: false, supportsBYOK: true, supportsLocal: false,
  },
  openai: {
    name: "openai", displayName: "OpenAI",
    defaultModel: "gpt-4o",
    models: ["gpt-4o", "gpt-4o-mini", "o3", "o4-mini"],
    baseUrl: "https://api.openai.com",
    supportsOAuth: false, supportsBYOK: true, supportsLocal: false,
  },
  gemini: {
    name: "gemini", displayName: "Google Gemini",
    defaultModel: "gemini-2.0-flash",
    models: ["gemini-2.5-pro", "gemini-2.0-flash", "gemini-2.0-flash-lite"],
    baseUrl: "https://generativelanguage.googleapis.com",
    supportsOAuth: true, supportsBYOK: true, supportsLocal: false,
  },
  mistral: {
    name: "mistral", displayName: "Mistral",
    defaultModel: "mistral-large-latest",
    models: ["mistral-large-latest", "codestral-latest", "mistral-small-latest"],
    baseUrl: "https://api.mistral.ai",
    supportsOAuth: false, supportsBYOK: true, supportsLocal: false,
  },
  copilot: {
    name: "copilot", displayName: "GitHub Copilot",
    defaultModel: "gpt-4o",
    models: ["gpt-4o", "gpt-4o-mini", "claude-sonnet-4-20250514"],
    baseUrl: "https://api.githubcopilot.com",
    supportsOAuth: true, supportsBYOK: false, supportsLocal: false,
  },
  ollama: {
    name: "ollama", displayName: "Ollama (local)",
    defaultModel: "llama3.2",
    models: ["llama3.2", "qwen2.5-coder", "phi4", "codellama"],
    baseUrl: "http://localhost:11434",
    supportsOAuth: false, supportsBYOK: false, supportsLocal: true,
  },
  "vercel-gateway": {
    name: "vercel-gateway", displayName: "Vercel AI Gateway",
    defaultModel: "anthropic/claude-sonnet-4-6",
    models: KNOWN_GATEWAY_MODELS.slice(0, 10),
    baseUrl: GATEWAY_BASE_URL,
    supportsOAuth: false, supportsBYOK: true, supportsLocal: false, supportsOIDC: true,
  },
};

// ─── Provider adapter ─────────────────────────────────────────────────────────

export class ProviderAdapter {
  async call(cred: ProviderCredential, req: ProviderRequest): Promise<ProviderResponse> {
    switch (cred.provider) {
      case "anthropic":       return this.callAnthropic(cred, req);
      case "openai":          return this.callOpenAI(cred, req);
      case "gemini":          return this.callGemini(cred, req);
      case "mistral":         return this.callMistral(cred, req);
      case "copilot":         return this.callCopilot(cred, req);
      case "ollama":          return this.callOllama(cred, req);
      case "vercel-gateway":  return this.callVercelGateway(cred, req);
      default: throw new Error(`Unknown provider: ${cred.provider}`);
    }
  }

  private async callAnthropic(cred: ProviderCredential, req: ProviderRequest): Promise<ProviderResponse> {
    const model = req.model ?? PROVIDER_CONFIGS.anthropic.defaultModel;
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cred.apiKey!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model, max_tokens: req.maxTokens ?? 4096,
        system: req.systemPrompt,
        messages: [{ role: "user", content: req.prompt }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return {
      content: data.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join(""),
      model, inputTokens: data.usage?.input_tokens ?? 0,
      outputTokens: data.usage?.output_tokens ?? 0, provider: "anthropic",
    };
  }

  private async callOpenAI(cred: ProviderCredential, req: ProviderRequest): Promise<ProviderResponse> {
    const model = req.model ?? PROVIDER_CONFIGS.openai.defaultModel;
    const messages: any[] = [];
    if (req.systemPrompt) messages.push({ role: "system", content: req.systemPrompt });
    messages.push({ role: "user", content: req.prompt });
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cred.apiKey}` },
      body: JSON.stringify({ model, messages, max_tokens: req.maxTokens ?? 4096 }),
    });
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return {
      content: data.choices[0]?.message?.content ?? "", model,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0, provider: "openai",
    };
  }

  private async callGemini(cred: ProviderCredential, req: ProviderRequest): Promise<ProviderResponse> {
    const model = req.model ?? PROVIDER_CONFIGS.gemini.defaultModel;
    const authHeader = cred.method === "oauth" ? { Authorization: `Bearer ${cred.accessToken}` } : {};
    const urlParam = cred.method === "byok" ? `?key=${cred.apiKey}` : "";
    const body: any = { contents: [{ parts: [{ text: req.prompt }] }] };
    if (req.systemPrompt) body.systemInstruction = { parts: [{ text: req.systemPrompt }] };
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent${urlParam}`,
      { method: "POST", headers: { "Content-Type": "application/json", ...authHeader }, body: JSON.stringify(body) }
    );
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return {
      content: data.candidates?.[0]?.content?.parts?.[0]?.text ?? "", model,
      inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0, provider: "gemini",
    };
  }

  private async callMistral(cred: ProviderCredential, req: ProviderRequest): Promise<ProviderResponse> {
    const model = req.model ?? PROVIDER_CONFIGS.mistral.defaultModel;
    const messages: any[] = [];
    if (req.systemPrompt) messages.push({ role: "system", content: req.systemPrompt });
    messages.push({ role: "user", content: req.prompt });
    const res = await fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cred.apiKey}` },
      body: JSON.stringify({ model, messages, max_tokens: req.maxTokens ?? 4096 }),
    });
    if (!res.ok) throw new Error(`Mistral ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return {
      content: data.choices[0]?.message?.content ?? "", model,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0, provider: "mistral",
    };
  }

  private async callCopilot(cred: ProviderCredential, req: ProviderRequest): Promise<ProviderResponse> {
    const model = req.model ?? PROVIDER_CONFIGS.copilot.defaultModel;
    const messages: any[] = [];
    if (req.systemPrompt) messages.push({ role: "system", content: req.systemPrompt });
    messages.push({ role: "user", content: req.prompt });
    const res = await fetch("https://api.githubcopilot.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cred.accessToken}`,
        "Copilot-Integration-Id": "spectre",
        "Editor-Version": "spectre/0.1.0",
      },
      body: JSON.stringify({ model, messages, max_tokens: req.maxTokens ?? 4096 }),
    });
    if (!res.ok) throw new Error(`Copilot ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return {
      content: data.choices[0]?.message?.content ?? "", model,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0, provider: "copilot",
    };
  }

  private async callOllama(cred: ProviderCredential, req: ProviderRequest): Promise<ProviderResponse> {
    const baseUrl = cred.baseUrl ?? PROVIDER_CONFIGS.ollama.baseUrl;
    const model = req.model ?? PROVIDER_CONFIGS.ollama.defaultModel;
    const messages: any[] = [];
    if (req.systemPrompt) messages.push({ role: "system", content: req.systemPrompt });
    messages.push({ role: "user", content: req.prompt });
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, stream: false }),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return {
      content: data.message?.content ?? "", model,
      inputTokens: data.prompt_eval_count ?? 0,
      outputTokens: data.eval_count ?? 0, provider: "ollama",
    };
  }

  private async callVercelGateway(cred: ProviderCredential, req: ProviderRequest): Promise<ProviderResponse> {
    const gatewayCred: VercelGatewayCredential = {
      method: (cred as any).oidcToken ? "oidc" : "api-key",
      apiKey: cred.apiKey,
      oidcToken: (cred as any).oidcToken,
    };
    const adapter = new VercelGatewayAdapter();
    return adapter.call(gatewayCred, req, { disallowPromptTraining: true });
  }
}

// ─── Vercel Gateway config (exported for CLI use) ────────────────────────────

export const VERCEL_GATEWAY_CONFIG = {
  name: "vercel-gateway" as const,
  displayName: "Vercel AI Gateway",
  defaultModel: "anthropic/claude-sonnet-4-6",
  models: KNOWN_GATEWAY_MODELS.slice(0, 8),
  baseUrl: GATEWAY_BASE_URL,
  supportsOAuth: false, supportsBYOK: true, supportsLocal: false, supportsOIDC: true,
  defaultRouteOptions: {
    zeroDataRetention: false,
    disallowPromptTraining: true,
  } satisfies VercelRouteOptions,
};

export async function callVercelGateway(
  cred: { apiKey?: string; oidcToken?: string; method?: string },
  req: ProviderRequest,
  routeOpts?: VercelRouteOptions
): Promise<ProviderResponse> {
  const gatewayCred: VercelGatewayCredential = {
    method: cred.method === "oidc" ? "oidc" : "api-key",
    apiKey: cred.apiKey,
    oidcToken: cred.oidcToken,
  };
  const adapter = new VercelGatewayAdapter();
  return adapter.call(gatewayCred, req, {
    ...VERCEL_GATEWAY_CONFIG.defaultRouteOptions,
    ...routeOpts,
  });
}
