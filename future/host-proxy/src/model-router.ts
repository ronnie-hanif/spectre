import { GatewayCatalogModel, GatewayModelId, fetchGatewayCatalog } from "./vercel-gateway";

// ─── Model selection mode ─────────────────────────────────────────────────────
// Only meaningful when authenticating via a Vercel AI Gateway key, because the
// gateway is what exposes a whole catalog of models behind one credential.
//
//   auto      — the harness picks the best model for each task automatically.
//               The user never thinks about models. This is the default.
//   advanced  — the harness presents the live catalog and the user chooses,
//               either once per session or per request.
//   pinned    — a single model is hardcoded (the pre-existing behaviour).

export type ModelMode = "auto" | "advanced" | "pinned";

// ─── Task classification ──────────────────────────────────────────────────────
// Auto mode routes based on what the request is actually doing. A security
// review needs a strong reasoning model; a commit-message needs a cheap fast
// one. Routing by task is where the gateway earns its keep.

export type TaskKind =
  | "security_review"   // scanning/analysing code for vulnerabilities — strongest
  | "code_generation"   // writing new feature code — strong coding model
  | "code_edit"         // small targeted edits — mid-tier
  | "planning"          // multi-step plans, architecture — strong reasoning
  | "summary"           // compaction, titles, commit messages — cheap + fast
  | "general";          // fallback

export interface TaskSignal {
  kind: TaskKind;
  // Rough token estimate of the prompt — large contexts need models that
  // handle them well and cheaply.
  promptTokens?: number;
  // If the user explicitly asked for the smartest/cheapest, honour it.
  preference?: "quality" | "speed" | "cost" | "balanced";
}

// ─── Capability tiers ─────────────────────────────────────────────────────────
// Models are grouped by capability tier. Auto mode picks a tier from the task,
// then picks the best *available* model in that tier from the live catalog.
// Ordered best-first within each tier.

interface TierDefinition {
  // Preferred models in priority order. First available wins.
  preferred: GatewayModelId[];
}

const TIERS: Record<"frontier" | "strong" | "fast", TierDefinition> = {
  // Frontier — maximum reasoning. Used for security review and planning.
  frontier: {
    preferred: [
      "anthropic/claude-opus-4-6",
      "anthropic/claude-sonnet-4-6",
      "openai/gpt-5.4",
      "google/gemini-2.5-pro",
      "openai/o3",
    ],
  },
  // Strong — excellent coding, lower cost than frontier. Default workhorse.
  strong: {
    preferred: [
      "anthropic/claude-sonnet-4-6",
      "openai/gpt-5.4",
      "mistral/codestral-latest",
      "google/gemini-2.5-pro",
      "meta/llama-4-maverick",
    ],
  },
  // Fast — cheap and quick. Used for summaries, titles, trivial edits.
  fast: {
    preferred: [
      "anthropic/claude-haiku-4-5",
      "openai/o4-mini",
      "google/gemini-2.0-flash",
      "openai/gpt-4o",
      "meta/llama-4-scout",
    ],
  },
};

// ─── Task → tier mapping ──────────────────────────────────────────────────────

function tierForTask(signal: TaskSignal): keyof typeof TIERS {
  // Explicit preference overrides task-based routing
  if (signal.preference === "quality") return "frontier";
  if (signal.preference === "cost" || signal.preference === "speed") return "fast";

  switch (signal.kind) {
    case "security_review":
    case "planning":
      return "frontier";
    case "code_generation":
    case "code_edit":
      return "strong";
    case "summary":
      return "fast";
    case "general":
    default:
      // Large prompts default to strong (they need the context handling);
      // small ones can use fast.
      return (signal.promptTokens ?? 0) > 8000 ? "strong" : "fast";
  }
}

// ─── Auto model selector ──────────────────────────────────────────────────────

export class ModelRouter {
  private catalog: GatewayCatalogModel[] = [];
  private catalogLoaded = false;

  // Load the live catalog once; auto-selection picks from what's actually
  // available to this gateway key, not a hardcoded guess.
  async loadCatalog(authToken: string): Promise<void> {
    try {
      this.catalog = await fetchGatewayCatalog(authToken);
      this.catalogLoaded = true;
    } catch {
      this.catalogLoaded = false;
    }
  }

  private isAvailable(modelId: GatewayModelId): boolean {
    // If we couldn't load the catalog, assume the preferred list is valid
    // (the gateway will error clearly if a model is genuinely unavailable).
    if (!this.catalogLoaded) return true;
    return this.catalog.some((m) => m.id === modelId);
  }

  // The core of auto mode: given a task, return the best available model.
  selectModel(signal: TaskSignal): GatewayModelId {
    const tier = tierForTask(signal);
    const candidates = TIERS[tier].preferred;

    for (const modelId of candidates) {
      if (this.isAvailable(modelId)) return modelId;
    }

    // Tier exhausted — walk down to the next tier rather than failing.
    const fallbackOrder: Array<keyof typeof TIERS> =
      tier === "frontier" ? ["strong", "fast"] :
      tier === "strong"   ? ["fast", "frontier"] :
                            ["strong", "frontier"];

    for (const t of fallbackOrder) {
      for (const modelId of TIERS[t].preferred) {
        if (this.isAvailable(modelId)) return modelId;
      }
    }

    // Absolute last resort — first model in the catalog, or a safe default.
    return this.catalog[0]?.id ?? "anthropic/claude-sonnet-4-6";
  }

  // For the UI: explain why a model was chosen (shown in --verbose / status).
  explainSelection(signal: TaskSignal): { model: GatewayModelId; tier: string; reason: string } {
    const tier = tierForTask(signal);
    const model = this.selectModel(signal);
    const reasonMap: Record<TaskKind, string> = {
      security_review: "security analysis needs maximum reasoning",
      planning:        "multi-step planning needs strong reasoning",
      code_generation: "code generation routed to a strong coding model",
      code_edit:       "targeted edit routed to a balanced model",
      summary:         "summary routed to a fast, low-cost model",
      general:         "general task routed by prompt size",
    };
    return { model, tier, reason: reasonMap[signal.kind] };
  }

  // For advanced mode: the catalog grouped by provider for the picker UI.
  getCatalogByProvider(): Record<string, GatewayCatalogModel[]> {
    const grouped: Record<string, GatewayCatalogModel[]> = {};
    for (const m of this.catalog) {
      (grouped[m.provider] ??= []).push(m);
    }
    return grouped;
  }

  getCatalog(): GatewayCatalogModel[] {
    return this.catalog;
  }
}

// ─── Task inference from a request ────────────────────────────────────────────
// The harness sets the task kind explicitly when it knows it (e.g. the scanner
// calls with security_review). When it doesn't, infer from the prompt.

export function inferTaskKind(prompt: string, systemPrompt?: string): TaskKind {
  const text = (systemPrompt ?? "") + " " + prompt;
  const lower = text.toLowerCase();

  if (/vulnerabilit|security|injection|exploit|cwe|owasp|audit/.test(lower)) {
    return "security_review";
  }
  if (/\bplan\b|architect|design the|break down|step.by.step/.test(lower)) {
    return "planning";
  }
  if (/summar|tl;?dr|commit message|title for|one line/.test(lower)) {
    return "summary";
  }
  if (/refactor|fix the|change the|update the|edit/.test(lower)) {
    return "code_edit";
  }
  if (/write|create|implement|build|generate|add a/.test(lower)) {
    return "code_generation";
  }
  return "general";
}
