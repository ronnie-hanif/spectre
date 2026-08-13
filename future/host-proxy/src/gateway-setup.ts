import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import chalk from "chalk";
import ora from "ora";
import { select, confirm, textInput, keyHints, numberSelect } from "../../tui/src/keys";
import {
  VercelGatewayCredential,
  VercelRouteOptions,
  fetchGatewayCatalog,
  GATEWAY_BASE_URL,
  KNOWN_GATEWAY_MODELS,
  resolveVercelAuth,
} from "./vercel-gateway";
import {
  isVercelLinked,
  getVercelProjectInfo,
  hasGatewayApiKey,
} from "./credentials";
import { ui } from "../../tui/src/ui";

// ─── Auto-detect and setup ────────────────────────────────────────────────────
// Called on `spectre start` if no explicit provider is configured.
// Checks for Vercel project link + gateway credentials automatically.

export async function autoDetectVercelGateway(projectDir: string): Promise<{
  detected: boolean;
  cred?: VercelGatewayCredential;
  method?: "oidc" | "api-key";
}> {
  // Check for API key first (most reliable)
  const apiKey = hasGatewayApiKey(projectDir);
  if (apiKey) {
    return {
      detected: true,
      cred: { method: "api-key", apiKey },
      method: "api-key",
    };
  }

  // Check for OIDC token from vercel env pull
  const oidcToken = process.env.VERCEL_OIDC_TOKEN;
  if (oidcToken && isVercelLinked(projectDir)) {
    return {
      detected: true,
      cred: { method: "oidc", oidcToken },
      method: "oidc",
    };
  }

  return { detected: false };
}

// ─── Interactive setup wizard ─────────────────────────────────────────────────

export async function setupVercelGateway(projectDir: string = process.cwd()): Promise<VercelGatewayCredential | null> {
  const isLinked = isVercelLinked(projectDir);
  const existingKey = hasGatewayApiKey(projectDir);

  console.log();
  console.log(
    "  " + chalk.hex("#888780")("VERCEL AI GATEWAY") +
    "  " + chalk.hex("#5F5E5A")("one endpoint, 100+ models")
  );
  console.log();

  // Show what we detected
  if (isLinked) {
    const info = getVercelProjectInfo(projectDir);
    console.log("  " + chalk.hex("#1D9E75")("●") + "  " + chalk.hex("#888780")("Vercel project linked") + (info.projectId ? chalk.hex("#5F5E5A")(` (${info.projectId})`) : ""));
  }
  if (existingKey) {
    console.log("  " + chalk.hex("#1D9E75")("●") + "  " + chalk.hex("#888780")("AI_GATEWAY_API_KEY found in environment"));
  }
  if (process.env.VERCEL_OIDC_TOKEN) {
    console.log("  " + chalk.hex("#1D9E75")("●") + "  " + chalk.hex("#888780")("VERCEL_OIDC_TOKEN found (valid 12h)"));
  }
  console.log();

  // Auth method selection
  const options = [
    {
      label: "API key",
      hint: "from vercel.com/dashboard → AI Gateway → API Keys",
      value: "api-key" as const,
    },
    {
      label: "OIDC token",
      hint: isLinked ? "run `vercel env pull` to refresh" : "requires `vercel link` first",
      value: "oidc" as const,
      danger: !isLinked,
    },
  ];

  if (existingKey) {
    const useExisting = await confirm("Use the detected AI_GATEWAY_API_KEY?", { default: true });
    if (useExisting) {
      return { method: "api-key", apiKey: existingKey };
    }
  }

  const method = await select(options, { title: "Authentication method" });
  if (!method) return null;

  if (method === "oidc") {
    if (!isLinked) {
      console.log();
      console.log("  " + chalk.hex("#EF9F27")("⚠") + "  " + chalk.hex("#888780")("Project not linked to Vercel. Run:"));
      console.log();
      console.log("    " + chalk.hex("#F1EFE8")("vercel link") + chalk.hex("#5F5E5A")("  then  ") + chalk.hex("#F1EFE8")("vercel env pull"));
      console.log();
      return null;
    }

    // Check if OIDC token is already available
    if (process.env.VERCEL_OIDC_TOKEN) {
      console.log("  " + chalk.hex("#1D9E75")("✓") + "  " + chalk.hex("#888780")("OIDC token ready"));
      return { method: "oidc", oidcToken: process.env.VERCEL_OIDC_TOKEN };
    }

    console.log();
    console.log("  " + chalk.hex("#888780")("Run this to pull credentials:"));
    console.log("  " + chalk.hex("#F1EFE8")("vercel env pull .env.local"));
    console.log();
    const ready = await confirm("Done? (press y when env pull is complete)", { default: true });
    if (!ready) return null;

    const envToken = process.env.VERCEL_OIDC_TOKEN;
    if (!envToken) {
      ui.error("VERCEL_OIDC_TOKEN still not found. Make sure to source the .env.local file.");
      return null;
    }

    return { method: "oidc", oidcToken: envToken };
  }

  // API key flow
  const apiKey = await textInput({
    prompt: "Vercel AI Gateway API key:",
    secret: true,
    validate: (v) => v.length < 10 ? "Key too short" : null,
  });

  return { method: "api-key", apiKey };
}

// ─── Route options wizard ─────────────────────────────────────────────────────
// Configure the security routing flags for this project.
// These get stored in .spectrerules and applied on every gateway request.

export async function configureRouteOptions(): Promise<VercelRouteOptions> {
  console.log();
  console.log(
    "  " + chalk.hex("#888780")("Security routing") +
    "  " + chalk.hex("#5F5E5A")("these flags are enforced by the gateway per-request")
  );
  console.log();

  console.log(
    "  " + chalk.hex("#5DCAA5")("disallowPromptTraining") +
    chalk.hex("#5F5E5A")(" — providers must not train on your code prompts")
  );
  const noTraining = await confirm("Enable? (recommended for source code)", { default: true });

  console.log();
  console.log(
    "  " + chalk.hex("#5DCAA5")("zeroDataRetention") +
    chalk.hex("#5F5E5A")(" — providers must not retain request data after response")
  );
  const zdr = await confirm("Enable? (Pro/Enterprise only — fails if no ZDR provider available)", { default: false });

  return {
    disallowPromptTraining: noTraining,
    zeroDataRetention: zdr,
  };
}

// ─── Model mode selector ──────────────────────────────────────────────────────

export async function selectModelMode(): Promise<import("./model-router").ModelMode> {
  console.log();
  const mode = await select(
    [
      {
        label: "Auto",
        hint: "Spectre picks the best model for each task — recommended",
        value: "auto" as const,
      },
      {
        label: "Advanced",
        hint: "you choose from the live catalog each session",
        value: "advanced" as const,
      },
      {
        label: "Pinned",
        hint: "lock to one specific model",
        value: "pinned" as const,
      },
    ],
    { title: "Model selection mode" }
  );
  return mode ?? "auto";
}

// ─── Runtime advanced-mode picker ─────────────────────────────────────────────
// Called at session start when modelMode === "advanced". Lets the end user
// choose which model this session runs on, from what's actually available.

export async function pickSessionModel(
  cred: VercelGatewayCredential
): Promise<string | null> {
  console.log();
  console.log("  " + chalk.hex("#888780")("Choose a model for this session"));
  return browseGatewayModels(cred);
}
// Interactive list of gateway models — lets the user pick their default.

export async function browseGatewayModels(
  cred: VercelGatewayCredential
): Promise<string | null> {
  const spinner = ora("Fetching model catalog from Vercel AI Gateway").start();

  let models;
  try {
    const token = await resolveVercelAuth(cred);
    models = await fetchGatewayCatalog(token);
    spinner.succeed(`${models.length} models available`);
  } catch (e: any) {
    spinner.warn("Could not fetch live catalog — using known models");
    models = KNOWN_GATEWAY_MODELS.map((id) => ({
      id, provider: id.split("/")[0],
      name: id.split("/")[1], owned_by: id.split("/")[0],
    }));
  }

  // Group by provider
  const byProvider: Record<string, typeof models> = {};
  for (const m of models) {
    const p = m.provider;
    if (!byProvider[p]) byProvider[p] = [];
    byProvider[p].push(m);
  }

  console.log();
  console.log("  " + chalk.hex("#888780")("Available providers"));
  console.log();

  const providerOptions = Object.keys(byProvider).map((p) => ({
    label: p,
    hint: `${byProvider[p].length} models`,
    value: p,
  }));

  const provider = await select(providerOptions, { title: "Select provider" });
  if (!provider) return null;

  const modelOptions = byProvider[provider].map((m) => ({
    label: m.id,
    hint: m.name,
    value: m.id,
  }));

  return select(modelOptions, { title: `${provider} models` });
}

// ─── `spectre gateway` command handler ───────────────────────────────────────

export async function handleGatewayCommand(
  subcommand: string,
  opts: { project?: string } = {}
): Promise<void> {
  const projectDir = opts.project ? path.resolve(opts.project) : process.cwd();

  switch (subcommand) {
    case "setup": {
      const cred = await setupVercelGateway(projectDir);
      if (!cred) {
        ui.error("Setup cancelled");
        return;
      }
      const routeOpts = await configureRouteOptions();

      // Model selection mode — only the gateway exposes a full catalog, so
      // this is where "auto pick" vs "let me choose" lives.
      const mode = await selectModelMode();
      let pinnedModel: string | undefined;
      if (mode === "pinned") {
        pinnedModel = (await browseGatewayModels(cred)) ?? undefined;
      }

      writeGatewayConfig(projectDir, cred, routeOpts, mode, pinnedModel);
      console.log();
      ui.success("Vercel AI Gateway configured");
      const modeLabel =
        mode === "auto"     ? "auto — Spectre picks the best model per task" :
        mode === "advanced" ? "advanced — you'll choose a model each session" :
                              `pinned — ${pinnedModel}`;
      console.log(chalk.hex("#888780")("  Model mode: ") + chalk.hex("#5DCAA5")(modeLabel));
      console.log(chalk.hex("#888780")("  View usage at vercel.com/dashboard → AI Gateway"));
      console.log();
      break;
    }

    case "mode": {
      const cfg = readGatewayConfig(projectDir);
      if (!cfg?.cred) {
        ui.error("Gateway not configured. Run `spectre gateway setup` first.");
        return;
      }
      const mode = await selectModelMode();
      let pinnedModel = cfg.defaultModel;
      if (mode === "pinned") {
        pinnedModel = (await browseGatewayModels(cfg.cred)) ?? cfg.defaultModel;
      }
      writeGatewayConfig(projectDir, cfg.cred, cfg.routeOpts, mode, pinnedModel);
      ui.success(`Model mode set to ${mode}`);
      break;
    }

    case "models": {
      const cfg = readGatewayConfig(projectDir);
      if (!cfg?.cred) {
        ui.error("Gateway not configured. Run `spectre gateway setup` first.");
        return;
      }
      const model = await browseGatewayModels(cfg.cred);
      if (model) {
        // Choosing a specific model implies pinned mode
        writeGatewayConfig(projectDir, cfg.cred, cfg.routeOpts, "pinned", model);
        ui.success(`Pinned model set to ${model}`);
      }
      break;
    }

    case "status": {
      renderGatewayStatus(projectDir);
      break;
    }

    default:
      console.log(chalk.hex("#888780")("  Usage: spectre gateway [setup|models|status]"));
  }
}

// ─── Config persistence ───────────────────────────────────────────────────────

interface GatewayConfig {
  cred: VercelGatewayCredential;
  routeOpts: VercelRouteOptions;
  modelMode: import("./model-router").ModelMode;
  defaultModel?: string;   // only used when modelMode === "pinned"
  configuredAt: string;
}

const configPath = (projectDir: string) =>
  path.join(os.homedir(), ".spectre", "gateway-" +
    require("crypto").createHash("sha256")
      .update(path.resolve(projectDir)).digest("hex").slice(0, 12) + ".json"
  );

function writeGatewayConfig(
  projectDir: string,
  cred: VercelGatewayCredential,
  routeOpts: VercelRouteOptions,
  modelMode: import("./model-router").ModelMode = "auto",
  defaultModel?: string
): void {
  fs.mkdirSync(path.join(os.homedir(), ".spectre"), { recursive: true });
  // Never persist the actual API key — credential manager handles that separately
  const safe: GatewayConfig = {
    cred: { method: cred.method },
    routeOpts,
    modelMode,
    defaultModel,
    configuredAt: new Date().toISOString(),
  };
  fs.writeFileSync(configPath(projectDir), JSON.stringify(safe, null, 2));
}

export function readGatewayConfig(projectDir: string): GatewayConfig | null {
  const p = configPath(projectDir);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, "utf-8")); } catch { return null; }
}

function renderGatewayStatus(projectDir: string): void {
  const cfg = readGatewayConfig(projectDir);
  const apiKey = hasGatewayApiKey(projectDir);
  const oidc = !!process.env.VERCEL_OIDC_TOKEN;
  const linked = isVercelLinked(projectDir);

  console.log();
  console.log("  " + chalk.hex("#888780")("GATEWAY STATUS"));
  console.log();

  const connected = !!(cfg || apiKey || oidc);
  console.log("  " + (connected ? chalk.hex("#1D9E75")("●") : chalk.hex("#5F5E5A")("○")) + "  " +
    (connected ? chalk.hex("#F1EFE8")("connected") : chalk.hex("#5F5E5A")("not configured")));

  if (apiKey) console.log("  " + chalk.hex("#1D9E75")("●") + "  " + chalk.hex("#888780")("API key: found"));
  if (oidc)   console.log("  " + chalk.hex("#1D9E75")("●") + "  " + chalk.hex("#888780")("OIDC token: active"));
  if (linked) console.log("  " + chalk.hex("#1D9E75")("●") + "  " + chalk.hex("#888780")("Vercel project: linked"));

  if (cfg) {
    const ro = cfg.routeOpts;
    console.log();
    console.log("  " + chalk.hex("#888780")("Model mode:") + "  " + chalk.hex("#5DCAA5")(
      cfg.modelMode === "auto"     ? "auto — Spectre picks per task" :
      cfg.modelMode === "advanced" ? "advanced — you choose each session" :
                                     `pinned — ${cfg.defaultModel ?? "?"}`
    ));
    console.log();
    console.log("  " + chalk.hex("#888780")("Route options:"));
    console.log("  " + (ro.disallowPromptTraining ? chalk.hex("#1D9E75")("✓") : chalk.hex("#5F5E5A")("✗")) + "  disallowPromptTraining");
    console.log("  " + (ro.zeroDataRetention ? chalk.hex("#1D9E75")("✓") : chalk.hex("#5F5E5A")("✗")) + "  zeroDataRetention");
  }

  if (!connected) {
    console.log();
    console.log("  " + chalk.hex("#5F5E5A")("Run `spectre gateway setup` to configure."));
  }

  console.log();
}
