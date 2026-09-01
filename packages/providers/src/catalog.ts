import type { ProviderId } from "@spectre-agent/shared";

export interface ModelInfo {
  id: string;
  provider: ProviderId;
  displayName: string;
  /** USD per 1M input tokens */
  inputPerMillion: number;
  /** USD per 1M output tokens */
  outputPerMillion: number;
}

export const MODEL_CATALOG: ModelInfo[] = [
  {
    id: "claude-sonnet-5",
    provider: "anthropic",
    displayName: "Claude Sonnet 5",
    inputPerMillion: 3,
    outputPerMillion: 15,
  },
  {
    id: "claude-opus-5",
    provider: "anthropic",
    displayName: "Claude Opus 5",
    inputPerMillion: 15,
    outputPerMillion: 75,
  },
  {
    id: "claude-sonnet-4-6",
    provider: "anthropic",
    displayName: "Claude Sonnet 4.6",
    inputPerMillion: 3,
    outputPerMillion: 15,
  },
  {
    id: "claude-haiku-4-5-20251001",
    provider: "anthropic",
    displayName: "Claude Haiku 4.5",
    inputPerMillion: 1,
    outputPerMillion: 5,
  },
  {
    id: "gpt-4o",
    provider: "openai",
    displayName: "GPT-4o",
    inputPerMillion: 2.5,
    outputPerMillion: 10,
  },
  {
    id: "gpt-4o-mini",
    provider: "openai",
    displayName: "GPT-4o mini",
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
  },
  {
    id: "o4-mini",
    provider: "openai",
    displayName: "o4-mini",
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
  },
  {
    id: "openai/gpt-4o",
    provider: "openai-compatible",
    displayName: "Gateway GPT-4o (compatible)",
    inputPerMillion: 2.5,
    outputPerMillion: 10,
  },
  {
    id: "anthropic/claude-sonnet-4",
    provider: "openai-compatible",
    displayName: "Gateway Claude Sonnet (compatible)",
    inputPerMillion: 3,
    outputPerMillion: 15,
  },
  {
    id: "llama3.2",
    provider: "openai-compatible",
    displayName: "Local / Ollama llama3.2",
    inputPerMillion: 0,
    outputPerMillion: 0,
  },
];

export function defaultModelFor(provider: ProviderId): string {
  const first = MODEL_CATALOG.find((m) => m.provider === provider);
  return first?.id ?? "claude-sonnet-5";
}

export function findModel(modelId: string): ModelInfo | undefined {
  return MODEL_CATALOG.find((m) => m.id === modelId);
}

export function estimateCostUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number
): number {
  const m = findModel(modelId);
  if (!m) {
    // Unknown model — rough mid-tier estimate
    return (inputTokens * 3 + outputTokens * 15) / 1_000_000;
  }
  return (
    (inputTokens * m.inputPerMillion + outputTokens * m.outputPerMillion) / 1_000_000
  );
}

export function modelsForProvider(provider: ProviderId): ModelInfo[] {
  return MODEL_CATALOG.filter((m) => m.provider === provider);
}
