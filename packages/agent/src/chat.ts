import * as path from "path";
import * as readline from "readline";
import chalk from "chalk";
import type {
  ChatMessage,
  PermissionPreset,
  ProviderId,
  ToolCall,
  ToolName,
} from "@spectre/shared";
import {
  complete,
  defaultModelFor,
  estimateCostUsd,
  firstConnectedProvider,
  listAuth,
  removeAuth,
  resolveAuth,
  saveAuth,
  MODEL_CATALOG,
} from "@spectre/providers";
import { PermissionManager, PRESET_LABELS } from "./permissions";
import { TOOL_DEFINITIONS } from "./tools/definitions";
import { runTool } from "./tools";
import { buildSystemPrompt } from "./system";
import {
  createHarnessState,
  describeHarness,
  ensureSpecDir,
  formatVerifyForPrompt,
  runVerify,
  type HarnessState,
} from "./harness";
import {
  askPermission,
  createRl,
  pickPermissionPreset,
  printBanner,
  printHelp,
  printLogo,
  question,
} from "./ui";

const MAX_TOOL_ROUNDS = 25;

export interface ChatOptions {
  projectDir?: string;
  model?: string;
  provider?: ProviderId;
  preset?: PermissionPreset;
  /** Skip interactive preset picker (tests / non-TTY) */
  skipPresetPrompt?: boolean;
}

interface SessionCost {
  inputTokens: number;
  outputTokens: number;
  usd: number;
}

export async function runChat(opts: ChatOptions = {}): Promise<number> {
  const projectDir = path.resolve(opts.projectDir ?? process.cwd());
  const rl = createRl();
  const harness = createHarnessState();

  try {
    printLogo();

    const preset =
      opts.preset ??
      (opts.skipPresetPrompt || !process.stdin.isTTY
        ? ("balanced" as PermissionPreset)
        : await pickPermissionPreset(rl));
    const permissions = new PermissionManager(preset);

    let provider = opts.provider ?? firstConnectedProvider();
    if (!provider) {
      console.log(chalk.yellow("\n  No provider connected yet."));
      provider = await connectFlow(rl);
    }

    let model = opts.model ?? defaultModelFor(provider);
    const cost: SessionCost = { inputTokens: 0, outputTokens: 0, usd: 0 };
    const messages: ChatMessage[] = [];

    printBanner({
      projectDir,
      model,
      provider,
      preset: permissions.preset,
      skipLogo: true,
      harness: describeHarness(harness),
    });

    while (true) {
      const input = (await question(rl, chalk.bold.cyan("you") + chalk.dim(" › "))).trim();
      if (!input) continue;

      if (input.startsWith("/")) {
        const result = await handleSlash(rl, input, {
          permissions,
          harness,
          projectDir,
          messages,
          getProvider: () => provider!,
          setProvider: (p) => {
            provider = p;
          },
          getModel: () => model,
          setModel: (m) => {
            model = m;
          },
          cost,
        });
        if (result === "exit") return 0;
        if (result?.prompt) {
          messages.push({ role: "user", content: result.prompt });
          try {
            await agentTurn({
              rl,
              messages,
              system: buildSystemPrompt(projectDir, harness),
              model,
              provider: provider!,
              projectDir,
              permissions,
              harness,
              cost,
            });
          } catch (err: any) {
            console.log(chalk.red(`\n  Error: ${err.message}\n`));
          }
        }
        continue;
      }

      messages.push({ role: "user", content: input });

      try {
        await agentTurn({
          rl,
          messages,
          system: buildSystemPrompt(projectDir, harness),
          model,
          provider: provider!,
          projectDir,
          permissions,
          harness,
          cost,
        });
      } catch (err: any) {
        console.log(chalk.red(`\n  Error: ${err.message}\n`));
      }
    }
  } finally {
    rl.close();
  }
}

async function agentTurn(ctx: {
  rl: readline.Interface;
  messages: ChatMessage[];
  system: string;
  model: string;
  provider: ProviderId;
  projectDir: string;
  permissions: PermissionManager;
  harness: HarnessState;
  cost: SessionCost;
}): Promise<void> {
  process.stdout.write(chalk.bold.hex("#E8E6E1")("spectre") + chalk.dim(" › "));

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await complete(
      {
        model: ctx.model,
        messages: ctx.messages,
        system: ctx.system,
        tools: TOOL_DEFINITIONS,
        maxTokens: 8192,
      },
      { provider: ctx.provider }
    );

    ctx.cost.inputTokens += result.usage.inputTokens;
    ctx.cost.outputTokens += result.usage.outputTokens;
    ctx.cost.usd += estimateCostUsd(
      result.model || ctx.model,
      result.usage.inputTokens,
      result.usage.outputTokens
    );

    const msg = result.message;
    ctx.messages.push(msg);

    if (msg.content) {
      if (round === 0) {
        process.stdout.write(msg.content + "\n");
      } else {
        console.log(msg.content);
      }
    } else if (round === 0 && msg.toolCalls?.length) {
      process.stdout.write("\n");
    }

    if (!msg.toolCalls?.length) {
      console.log();
      return;
    }

    for (const tc of msg.toolCalls) {
      await executeToolCall(ctx, tc);
    }
  }

  console.log(chalk.yellow("  (stopped: too many tool rounds)\n"));
}

async function executeToolCall(
  ctx: {
    rl: readline.Interface;
    messages: ChatMessage[];
    projectDir: string;
    permissions: PermissionManager;
    harness: HarnessState;
  },
  tc: ToolCall
): Promise<void> {
  const name = tc.name as ToolName;
  const detail = toolDetail(name, tc.arguments);
  const decision = ctx.permissions.decide(name, detail);
  const effect = decision.effect;

  if (effect === "deny") {
    console.log(
      chalk.red(
        `  ✗ ${name} denied` +
          (decision.riskLabel ? ` [${decision.riskLabel}]` : "") +
          (decision.reason ? ` — ${decision.reason}` : "")
      )
    );
    ctx.messages.push({
      role: "tool",
      toolCallId: tc.id,
      name,
      content: `Permission denied for ${name}.${decision.reason ? " " + decision.reason : ""}`,
    });
    return;
  }

  if (effect === "ask") {
    const choice = await askPermission(ctx.rl, name, detail, {
      riskLabel: decision.riskLabel,
      reason: decision.reason,
    });
    if (choice === "reject") {
      ctx.messages.push({
        role: "tool",
        toolCallId: tc.id,
        name,
        content: "User rejected this tool call.",
      });
      return;
    }
    if (choice === "always") {
      ctx.permissions.rememberAlways(name, detail);
    }
  }

  process.stdout.write(chalk.dim(`  ▸ ${name} ${shortDetail(detail)}\n`));
  const result = runTool(name, tc.arguments, {
    projectDir: ctx.projectDir,
    harness: ctx.harness,
  });

  if (result.blocked) {
    const reason = result.findings?.length
      ? `${result.findings.length} security finding(s)`
      : result.output.includes("PATH JAIL")
        ? "path jail"
        : "harness phase gate";
    console.log(chalk.red(`  ✗ blocked — ${reason}`));
  } else if (!result.ok && name === "bash") {
    console.log(chalk.yellow(`  ⚠ ${name} exited non-zero`));
  }

  ctx.messages.push({
    role: "tool",
    toolCallId: tc.id,
    name,
    content: result.output,
  });
}

function toolDetail(name: ToolName, args: Record<string, unknown>): string {
  if (name === "bash") return String(args.command ?? "");
  if (name === "read" || name === "write" || name === "edit" || name === "scan") {
    return String(args.path ?? (name === "scan" ? "." : ""));
  }
  if (name === "grep") return String(args.pattern ?? "");
  if (name === "glob") return String(args.pattern ?? "");
  return JSON.stringify(args);
}

function shortDetail(detail: string): string {
  const s = detail.replace(/\s+/g, " ").trim();
  return s.length > 80 ? s.slice(0, 77) + "…" : s;
}

async function handleSlash(
  rl: readline.Interface,
  input: string,
  ctx: {
    permissions: PermissionManager;
    harness: HarnessState;
    projectDir: string;
    messages: ChatMessage[];
    getProvider: () => ProviderId;
    setProvider: (p: ProviderId) => void;
    getModel: () => string;
    setModel: (m: string) => void;
    cost: SessionCost;
  }
): Promise<"exit" | { prompt?: string } | void> {
  const [cmd, ...rest] = input.slice(1).trim().split(/\s+/);
  const arg = rest.join(" ").trim();

  switch (cmd.toLowerCase()) {
    case "exit":
    case "quit":
    case "q":
      return "exit";
    case "help":
    case "h":
      printHelp();
      return;
    case "cost": {
      const c = ctx.cost;
      console.log(
        chalk.dim(
          `\n  tokens  in ${c.inputTokens}  out ${c.outputTokens}  ·  est. $${c.usd.toFixed(4)}\n`
        )
      );
      return;
    }
    case "harness":
    case "phase": {
      console.log();
      console.log(`  ${describeHarness(ctx.harness)}`);
      console.log(
        chalk.dim(
          "  flow: /research → /plan → (annotate) → /approve → /implement → /finish"
        )
      );
      console.log(chalk.dim("  /chat returns to freeform mode (product writes allowed)\n"));
      return;
    }
    case "chat": {
      ctx.harness.phase = "chat";
      ctx.harness.activeSkill = "spectre-orchestrator";
      ctx.harness.planApproved = false;
      console.log(chalk.green("\n  phase → chat (freeform; still security-gated)\n"));
      return;
    }
    case "research": {
      const title = arg || "research";
      ctx.harness.specDir = ensureSpecDir(ctx.projectDir, title);
      ctx.harness.phase = "research";
      ctx.harness.planApproved = false;
      ctx.harness.activeSkill = "spectre-research";
      console.log(
        chalk.green(
          `\n  phase → research  ·  ${ctx.harness.specDir}\n`
        )
      );
      return {
        prompt:
          `Start spectre-research for: ${title}\n` +
          `Write findings to ${ctx.harness.specDir}/research.md. ` +
          `Include a Security surface section. Do not implement. Stop when the file is written.`,
      };
    }
    case "plan": {
      if (!ctx.harness.specDir) {
        ctx.harness.specDir = ensureSpecDir(ctx.projectDir, arg || "plan");
      }
      ctx.harness.phase = "plan";
      ctx.harness.planApproved = false;
      ctx.harness.activeSkill = "spectre-plan";
      console.log(
        chalk.green(`\n  phase → plan  ·  ${ctx.harness.specDir}\n`)
      );
      return {
        prompt: arg
          ? `I annotated or want a plan update: ${arg}\n` +
            `Using spectre-plan, update ${ctx.harness.specDir}/plan.md. ` +
            `Address all notes. Do not implement. End with "Plan ready for review."`
          : `Using spectre-plan, write ${ctx.harness.specDir}/plan.md based on research ` +
            `(read research.md if present). Include Security considerations and a todo checklist. ` +
            `Do not implement. End with "Plan ready for review."`,
      };
    }
    case "approve": {
      ctx.harness.phase = "approved";
      ctx.harness.planApproved = true;
      ctx.harness.activeSkill = "spectre-orchestrator";
      console.log(
        chalk.green(
          "\n  plan approved. Say /implement when you want execution to start.\n"
        )
      );
      return;
    }
    case "implement":
    case "go": {
      if (!ctx.harness.planApproved && ctx.harness.phase !== "implement") {
        console.log(
          chalk.yellow(
            "\n  Plan not approved yet. Review the plan, then /approve — or /chat to freeform.\n"
          )
        );
        return;
      }
      ctx.harness.phase = "implement";
      ctx.harness.activeSkill = "spectre-implement";
      console.log(chalk.green("\n  phase → implement\n"));
      return {
        prompt:
          (arg ||
            "Implement it all. When you're done with a task, mark it completed in plan.md. " +
              "Do not stop until all tasks are completed. Continuously typecheck. " +
              "Do not add unnecessary comments. Stay within the approved plan.") +
          `\nActive spec dir: ${ctx.harness.specDir ?? "(inline plan in conversation)"}` +
          "\n\nWhen implementation is complete, do NOT claim final done yet — tell the user to run /finish. " +
          "The verify gate (scan + typecheck) is the completion criterion.",
      };
    }
    case "finish": {
      ctx.harness.phase = "finish";
      ctx.harness.activeSkill = "spectre-finish";
      console.log(chalk.dim("\n  running verify gate (scan + typecheck)…"));
      const evidence = runVerify(ctx.projectDir, {
        target: ctx.harness.specDir ? undefined : undefined,
      });
      ctx.harness.lastVerify = evidence;
      if (evidence.ok) {
        console.log(chalk.green("  verify PASS\n"));
      } else {
        console.log(chalk.red("  verify FAIL — do not claim done\n"));
        console.log(chalk.dim(evidence.summary.split("\n").map((l) => "  " + l).join("\n")));
        console.log();
      }
      return {
        prompt:
          "Using spectre-finish.\n\n" +
          formatVerifyForPrompt(evidence) +
          "\n\nWrite a short Done report only if VERIFY PASS. " +
          "If VERIFY FAIL, list what to fix and stop — do not claim completion. " +
          "Do not push or open a PR unless I ask.",
      };
    }
    case "permissions":
    case "permission": {
      if (arg === "cautious" || arg === "balanced" || arg === "autopilot") {
        ctx.permissions.setPreset(arg);
        console.log(chalk.green(`\n  preset → ${arg}\n`));
        return;
      }
      console.log();
      console.log(`  current: ${chalk.cyan(ctx.permissions.preset)}`);
      console.log(`  ${PRESET_LABELS[ctx.permissions.preset]}`);
      console.log(chalk.dim("  change: /permissions cautious|balanced|autopilot"));
      console.log();
      return;
    }
    case "models":
    case "model": {
      if (arg) {
        const found = MODEL_CATALOG.find((m) => m.id === arg || m.displayName === arg);
        if (!found) {
          console.log(chalk.yellow(`\n  Unknown model '${arg}'. Try /models\n`));
          return;
        }
        if (!resolveAuth(found.provider)) {
          console.log(
            chalk.yellow(
              `\n  Provider '${found.provider}' not connected. /connect ${found.provider}\n`
            )
          );
          return;
        }
        ctx.setProvider(found.provider);
        ctx.setModel(found.id);
        console.log(chalk.green(`\n  model → ${found.provider}/${found.id}\n`));
        return;
      }
      console.log();
      for (const m of MODEL_CATALOG) {
        const connected = !!resolveAuth(m.provider);
        const active =
          m.id === ctx.getModel() ? chalk.green(" ●") : chalk.dim(" ·");
        const status = connected ? "" : chalk.dim(" (not connected)");
        console.log(
          `${active} ${m.id}  ${chalk.dim(m.displayName)}  $${m.inputPerMillion}/$${m.outputPerMillion} per 1M${status}`
        );
      }
      console.log(chalk.dim("\n  switch: /models <model-id>\n"));
      return;
    }
    case "connect": {
      const provider = (arg as ProviderId) || undefined;
      const p = await connectFlow(rl, provider);
      ctx.setProvider(p);
      ctx.setModel(defaultModelFor(p));
      console.log(chalk.green(`\n  connected ${p} · model ${ctx.getModel()}\n`));
      return;
    }
    case "disconnect": {
      const p = (arg as ProviderId) || ctx.getProvider();
      removeAuth(p);
      console.log(chalk.dim(`\n  removed credentials for ${p}\n`));
      return;
    }
    case "status": {
      console.log();
      console.log(`  provider  ${ctx.getProvider()}`);
      console.log(`  model     ${ctx.getModel()}`);
      console.log(`  preset    ${ctx.permissions.preset}`);
      console.log(`  harness   ${describeHarness(ctx.harness)}`);
      const auth = listAuth();
      console.log(`  auth      ${auth.map((a) => a.provider).join(", ") || "(none stored)"}`);
      console.log();
      return;
    }
    default:
      console.log(chalk.yellow(`\n  Unknown command /${cmd}. Try /help\n`));
  }
}

async function connectFlow(
  rl: readline.Interface,
  forced?: ProviderId
): Promise<ProviderId> {
  console.log();
  let provider: ProviderId = forced ?? "anthropic";
  if (!forced) {
    console.log(chalk.bold("  Connect a provider"));
    console.log(`  ${chalk.cyan("1")}  Anthropic`);
    console.log(`  ${chalk.cyan("2")}  OpenAI`);
    console.log(`  ${chalk.cyan("3")}  OpenAI-compatible (Gateway, Ollama, proxy)`);
    console.log();
    while (true) {
      const ans = (await question(rl, chalk.dim("  Choose 1/2/3 [1]: "))).trim();
      if (!ans || ans === "1") {
        provider = "anthropic";
        break;
      }
      if (ans === "2") {
        provider = "openai";
        break;
      }
      if (ans === "3") {
        provider = "openai-compatible";
        break;
      }
    }
  }

  let baseUrl: string | undefined;
  if (provider === "openai-compatible") {
    baseUrl = (
      await question(
        rl,
        chalk.dim("  Base URL [http://localhost:11434/v1]: ")
      )
    ).trim() || "http://localhost:11434/v1";
  }

  const keyPrompt =
    provider === "openai-compatible"
      ? "  API key (optional for local, Enter to skip): "
      : "  API key: ";
  const apiKey = (await question(rl, chalk.dim(keyPrompt))).trim();

  if (provider !== "openai-compatible" && !apiKey) {
    throw new Error("API key required");
  }

  saveAuth({
    provider,
    apiKey: apiKey || undefined,
    baseUrl,
    label: provider,
  });

  // Prefer env-free confirmation
  const check = resolveAuth(provider);
  if (!check) throw new Error("Failed to store credentials");
  return provider;
}
