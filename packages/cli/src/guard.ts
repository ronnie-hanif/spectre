import * as path from "path";
import * as fs from "fs";
import { spawn, spawnSync } from "child_process";
import chalk from "chalk";

// ─── spectre guard <agent> [path] ─────────────────────────────────────────────
// Spec §6.7: the supervisor harness. Registers Spectre's integration for an AI
// agent (idempotently), then spawns the agent so the user works with Spectre
// underneath. Spectre calls no LLM — the agent owns the model, we own the gate.

export type AgentName = "opencode" | "claude";

const AGENT_BIN: Record<AgentName, string> = {
  opencode: "opencode",
  claude: "claude",
};

export const VALID_AGENTS = Object.keys(AGENT_BIN) as AgentName[];

/** Agent binary — overridable per-agent via SPECTRE_GUARD_<AGENT>_BIN. */
function agentBin(agent: AgentName): string {
  return process.env[`SPECTRE_GUARD_${agent.toUpperCase()}_BIN`] ?? AGENT_BIN[agent];
}

interface SpectreAssets {
  plugin: string;
  mcp: string;
}

/** Absolute paths to the built integration packages (unpublished-local dev). */
function spectreAssets(): SpectreAssets {
  const packagesDir = path.resolve(__dirname, "..", "..");
  return {
    plugin: path.join(packagesDir, "opencode-plugin", "dist", "index.js"),
    mcp: path.join(packagesDir, "mcp", "dist", "index.js"),
  };
}

/** Strip // and block comments outside strings — opencode.json is JSONC in the wild. */
function stripJsonComments(src: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i], next = src[i + 1];
    if (inString) {
      out += c;
      if (c === "\\") { out += next ?? ""; i++; }
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; out += c; continue; }
    if (c === "/" && next === "/") { while (i < src.length && src[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && next === "*") { while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i++; continue; }
    out += c;
  }
  return out;
}

function parseJsonFile(filePath: string): any {
  const raw = fs.readFileSync(filePath, "utf-8");
  try {
    return JSON.parse(raw);
  } catch {
    return JSON.parse(stripJsonComments(raw)); // throws with a JSONC-aware message if still bad
  }
}

/**
 * Merge a key-set into a JSON(C) config file (idempotent). NEVER clobbers:
 * if the existing file can't be parsed, this throws instead of wiping it.
 */
function mergeJsonConfig(filePath: string, merge: (cfg: any) => void): void {
  let cfg: any = {};
  if (fs.existsSync(filePath)) {
    cfg = parseJsonFile(filePath); // throws on unparseable content — safe
  }
  merge(cfg);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(cfg, null, 2) + "\n", "utf-8");
}

function opencodeConfigPath(projectDir: string): string {
  if (fs.existsSync(path.join(projectDir, "opencode.json"))) {
    return path.join(projectDir, "opencode.json");
  }
  if (fs.existsSync(path.join(projectDir, ".opencode", "opencode.json"))) {
    return path.join(projectDir, ".opencode", "opencode.json");
  }
  return path.join(projectDir, "opencode.json");
}

export interface GuardOptions {
  dryRun?: boolean;
  agentArgs?: string[];
}

export async function runGuard(
  agent: AgentName,
  targetPath: string = ".",
  opts: GuardOptions = {}
): Promise<number> {
  const projectDir = path.resolve(targetPath);
  const bin = agentBin(agent);
  const assets = spectreAssets();

  // ── Pre-flight ───────────────────────────────────────────────────────────
  const which = spawnSync("which", [bin], { encoding: "utf-8" });
  const binPath = (which.stdout ?? "").trim().split("\n")[0] || null;

  for (const [name, p] of Object.entries(assets)) {
    if (!fs.existsSync(p)) {
      console.error(
        `  Spectre ${name} build not found: ${p}\n` +
        `  Run: pnpm --filter @spectre-agent/${name === "plugin" ? "opencode-plugin" : name} build`
      );
      return 2;
    }
  }

  // ── Plan the integration ─────────────────────────────────────────────────
  const steps: Array<{ label: string; run: () => void }> = [];

  if (agent === "opencode") {
    const configPath = opencodeConfigPath(projectDir);
    steps.push({
      label: `register plugin + MCP in ${path.relative(process.cwd(), configPath)}`,
      run: () => {
        mergeJsonConfig(configPath, (cfg) => {
          const plugins: string[] = Array.isArray(cfg.plugin) ? cfg.plugin : [];
          // Opencode dedupes packages by name; for local paths, keep exactly one spectre entry.
          cfg.plugin = [...plugins.filter((p) => !p.includes("spectre")), assets.plugin];
          cfg.mcp = {
            ...(cfg.mcp ?? {}),
            spectre: { type: "local", command: ["node", assets.mcp], enabled: true },
          };
        });
      },
    });
  } else {
    const settingsPath = path.join(projectDir, ".claude", "settings.json");
    steps.push({
      label: `merge mcpServers.spectre into ${path.relative(process.cwd(), settingsPath)}`,
      run: () => {
        mergeJsonConfig(settingsPath, (cfg) => {
          cfg.mcpServers = {
            ...(cfg.mcpServers ?? {}),
            spectre: { command: "node", args: [assets.mcp] },
          };
        });
      },
    });
  }

  // ── Banner ───────────────────────────────────────────────────────────────
  console.log();
  console.log(
    "  " + chalk.hex("#1D9E75").bold("spectre guard") +
    chalk.hex("#888780")(` — ${agent} under supervision`)
  );
  console.log();

  if (!binPath) {
    console.log(chalk.red(`  ✗ '${bin}' not found on PATH.`));
    console.log(
      chalk.dim(
        agent === "opencode"
          ? "    Install: npm i -g opencode-ai"
          : "    Install: https://claude.ai/code"
      )
    );
    console.log();
    return 2;
  }

  if (opts.dryRun) {
    for (const s of steps) console.log("  • " + chalk.dim(s.label));
    console.log("  • " + chalk.dim(`spawn: ${binPath} ${(opts.agentArgs ?? []).join(" ")} (cwd: ${projectDir})`));
    console.log();
    return 0;
  }

  for (const s of steps) {
    try {
      s.run();
      console.log("  " + chalk.green("✓") + " " + chalk.dim(s.label));
    } catch (err: any) {
      console.log("  " + chalk.red("✗") + ` ${s.label} — ${err.message}`);
      return 2;
    }
  }
  console.log();
  console.log(chalk.dim("  Launching agent — every write is scanned in-session. Ctrl+C / exit ends both."));
  console.log();

  // ── Spawn the agent ──────────────────────────────────────────────────────
  const child = spawn(binPath, opts.agentArgs ?? [], {
    cwd: projectDir,
    stdio: "inherit",
    env: process.env,
  });

  const forward = (sig: NodeJS.Signals) => child.kill(sig);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);

  return await new Promise<number>((resolve) => {
    child.on("error", (err) => {
      console.error(`  failed to launch ${bin}: ${err.message}`);
      resolve(2);
    });
    child.on("close", (code, signal) => {
      console.log();
      console.log(
        chalk.dim(`  ${agent} exited${signal ? ` (${signal})` : ""} — Spectre supervision ended.`)
      );
      console.log();
      resolve(code ?? 0);
    });
  });
}
