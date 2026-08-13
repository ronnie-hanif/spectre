import * as path from "path";
import { ProviderName } from "./credentials";
import { ProviderRequest, ProviderResponse, callVercelGateway } from "./providers";
import {
  autoDetectVercelGateway,
  readGatewayConfig,
} from "./gateway-setup";
import { CredentialManager } from "./credentials";
import { ProviderAdapter } from "./providers";
import { ModelRouter, inferTaskKind, TaskKind } from "./model-router";

// ─── Smart provider resolver ──────────────────────────────────────────────────
// Priority order:
//   1. Vercel AI Gateway (if configured or auto-detected)
//   2. User's preferred provider (from `spectre auth use`)
//   3. First connected direct provider

export class SmartProviderResolver {
  private creds: CredentialManager;
  private adapter: ProviderAdapter;
  private projectDir: string;
  private router = new ModelRouter();
  private routerReady = false;
  // Set once per session when modelMode === "advanced" (the user's pick).
  private sessionModel?: string;

  constructor(projectDir: string = process.cwd()) {
    this.creds = new CredentialManager();
    this.adapter = new ProviderAdapter();
    this.projectDir = projectDir;
  }

  async init(): Promise<void> {
    await this.creds.init();
  }

  // Advanced mode: the CLI calls this at session start with the user's choice.
  setSessionModel(model: string): void {
    this.sessionModel = model;
  }

  async resolveAndCall(
    req: ProviderRequest,
    preferredProvider?: ProviderName,
    preferredModel?: string
  ): Promise<ProviderResponse & { via: string }> {
    // ── 1. Try Vercel AI Gateway ───────────────────────────────────────────
    const gatewayResult = await this.tryGateway(req, preferredModel);
    if (gatewayResult) return gatewayResult;

    // ── 2. Try user's preferred provider ──────────────────────────────────
    const target = preferredProvider ?? await this.firstConnectedProvider();
    if (!target) {
      throw new Error(
        "No AI provider connected.\n" +
        "  Run `spectre gateway setup`  — Vercel AI Gateway (recommended)\n" +
        "  Run `spectre auth add`       — direct provider connection"
      );
    }

    const cred = await this.creds.retrieve(target);
    if (!cred) throw new Error(`${target} credentials not found`);

    const resp = await this.adapter.call(cred, { ...req, model: preferredModel ?? req.model });
    return { ...resp, via: target };
  }

  // ── Gateway attempt ────────────────────────────────────────────────────────

  private async tryGateway(
    req: ProviderRequest,
    preferredModel?: string
  ): Promise<(ProviderResponse & { via: string }) | null> {
    // Check explicit gateway config first
    const cfg = readGatewayConfig(this.projectDir);

    // Then try auto-detection from env
    const detected = await autoDetectVercelGateway(this.projectDir);

    const cred = cfg?.cred
      ? {
          apiKey: await this.resolveGatewayKey(cfg.cred),
          oidcToken: process.env.VERCEL_OIDC_TOKEN,
          method: cfg.cred.method,
        }
      : detected.detected
      ? {
          apiKey: detected.cred?.apiKey,
          oidcToken: detected.cred?.oidcToken,
          method: detected.method ?? "api-key",
        }
      : null;

    if (!cred) return null;

    // ── Model selection by mode ─────────────────────────────────────────────
    // auto     → ModelRouter picks per task from the live catalog
    // advanced → the model the user chose at session start
    // pinned   → the configured defaultModel
    // An explicit preferredModel (e.g. --model flag) always wins.
    const mode = cfg?.modelMode ?? "auto";
    let model: string;

    if (preferredModel) {
      model = preferredModel;
    } else if (mode === "advanced" && this.sessionModel) {
      model = this.sessionModel;
    } else if (mode === "pinned" && cfg?.defaultModel) {
      model = cfg.defaultModel;
    } else if (mode === "auto") {
      // Load the catalog once so auto-selection picks from what's available.
      if (!this.routerReady && cred.apiKey) {
        await this.router.loadCatalog(cred.apiKey);
        this.routerReady = true;
      }
      const kind: TaskKind =
        (req as any).taskKind ?? inferTaskKind(req.prompt, req.systemPrompt);
      model = this.router.selectModel({
        kind,
        promptTokens: Math.ceil((req.prompt?.length ?? 0) / 4),
      });
    } else {
      model = cfg?.defaultModel ?? "anthropic/claude-sonnet-4-6";
    }

    try {
      const resp = await callVercelGateway(
        cred,
        { ...req, model },
        cfg?.routeOpts
      );
      return { ...resp, via: `vercel-gateway/${model}` };
    } catch (e: any) {
      // Gateway failed — fall through to direct providers
      // Don't throw unless there's no fallback
      console.error(`[spectre] gateway error: ${e.message} — falling back to direct provider`);
      return null;
    }
  }

  private async resolveGatewayKey(cred: { method: string; apiKey?: string }): Promise<string | undefined> {
    if (cred.method === "api-key" && cred.apiKey) return cred.apiKey;
    // Try to retrieve from credential manager
    const stored = await this.creds.retrieve("vercel-gateway" as any).catch(() => null);
    return (stored as any)?.apiKey;
  }

  private async firstConnectedProvider(): Promise<ProviderName | null> {
    const preferred = this.readPreferredProvider();
    if (preferred) {
      const cred = await this.creds.retrieve(preferred);
      if (cred) return preferred;
    }
    const connected = await this.creds.listConnected();
    return connected[0] ?? null;
  }

  private readPreferredProvider(): ProviderName | null {
    try {
      const p = path.join(require("os").homedir(), ".spectre", "preferred-provider.json");
      const data = JSON.parse(require("fs").readFileSync(p, "utf-8"));
      return data.provider ?? null;
    } catch { return null; }
  }

  // ── Status for `spectre start` banner ─────────────────────────────────────

  async getActiveProviderLabel(): Promise<string> {
    const cfg = readGatewayConfig(this.projectDir);
    const detected = await autoDetectVercelGateway(this.projectDir);

    if (cfg || detected.detected) {
      const mode = cfg?.modelMode ?? "auto";
      if (mode === "auto") return "vercel gateway · auto-select";
      if (mode === "advanced") {
        return this.sessionModel
          ? `vercel gateway · ${this.sessionModel}`
          : "vercel gateway · advanced (choose at start)";
      }
      const model = cfg?.defaultModel ?? "anthropic/claude-sonnet-4-6";
      return `vercel gateway · ${model}`;
    }

    const provider = await this.firstConnectedProvider();
    return provider ?? "none";
  }

  // Whether the active gateway config wants the user to pick a model at start.
  async needsSessionModelPick(): Promise<boolean> {
    const cfg = readGatewayConfig(this.projectDir);
    return cfg?.modelMode === "advanced" && !this.sessionModel;
  }
}
