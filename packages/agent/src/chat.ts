import * as path from "path";
import * as readline from "readline";
import type {
  ChatMessage,
  PermissionPreset,
  ProviderId,
  ToolCall,
  ToolName,
} from "@spectre-agent/shared";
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
} from "@spectre-agent/providers";
import { PermissionManager, PRESET_LABELS } from "./permissions";
import { TOOL_DEFINITIONS } from "./tools/definitions";
import { runToolAsync } from "./tools";
import { buildSystemPrompt } from "./system";
import {
  beginAdaptiveWorkflow,
  classifyTaskComplexity,
  compileSessionPolicy,
  compressToolOutput,
  compactInPlace,
  createHarnessState,
  createPerfMetrics,
  createWorkingState,
  describeComplexity,
  describeHarness,
  ensureSpecDir,
  formatPerfReport,
  enforceDoneClaim,
  formatVerifyForPrompt,
  formatWorkingStateDelta,
  getSkill,
  latestSession,
  listRuns,
  loadSession,
  loadSkills,
  saveSession,
  type HarnessPhase,
  type StoredSession,
  normalizeScopeGlob,
  planVerification,
  refreshBranchPolicy,
  RunLedger,
  runPlannedVerify,
  runVerify,
  slugify,
  type HarnessPerfMetrics,
  type HarnessState,
  type SessionPolicy,
  type AgentWorkingState,
} from "./harness";
import {
  askPermission,
  createRl,
  pickPermissionPreset,
  printBanner,
  printCcrNote,
  printError,
  printHelp,
  printLogo,
  printMuted,
  printOk,
  printPhase,
  printSection,
  printToolBlocked,
  printToolDenied,
  printToolStart,
  printToolWarn,
  printWarn,
  question,
  spectrePromptText,
  statusDot,
  theme,
  userPromptText,
} from "./ui";

const MAX_TOOL_ROUNDS = 25;

export interface ChatOptions {
  projectDir?: string;
  model?: string;
  provider?: ProviderId;
  preset?: PermissionPreset;
  /** Skip interactive preset picker (tests / non-TTY) */
  skipPresetPrompt?: boolean;
  /** Optional stable workflow id for this session */
  workflowId?: string;
  /** Resume a saved session by id (.spectre/sessions/<id>.json) */
  resume?: string;
  /** Resume the most recent saved session for this project */
  continueLast?: boolean;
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
  if (opts.workflowId) {
    harness.workflowId = slugify(opts.workflowId);
  }
  harness.ledger = new RunLedger(projectDir, {
    runId: harness.runId,
    workflowId: harness.workflowId,
    policyVersion: harness.policyVersion,
  });

  // Session resume (0.3.0): hydrate from .spectre/sessions/ when asked.
  const resumeFrom: StoredSession | null = opts.resume
    ? loadSession(projectDir, opts.resume)
    : opts.continueLast
      ? latestSession(projectDir)
      : null;
  const sessionId = resumeFrom?.sessionId ?? harness.runId;
  const sessionCreatedAt = resumeFrom?.createdAt ?? new Date().toISOString();

  try {
    printLogo();

    const preset =
      opts.preset ??
      resumeFrom?.preset ??
      (opts.skipPresetPrompt || !process.stdin.isTTY
        ? ("balanced" as PermissionPreset)
        : await pickPermissionPreset(rl));
    const permissions = new PermissionManager(preset);
    const sessionPolicy = compileSessionPolicy({
      projectDir,
      preset,
      workflowId: harness.workflowId,
      allowMainWrites: harness.allowMainWrites,
      scopeGlobs: harness.scopeGlobs,
      policyVersion: harness.policyVersion,
    });
    const workingState = createWorkingState(harness.phase);
    const perf = createPerfMetrics();

    let provider =
      opts.provider ?? resumeFrom?.provider ?? firstConnectedProvider();
    if (!provider) {
      printWarn("No provider connected yet.");
      provider = await connectFlow(rl);
    }

    let model = opts.model ?? resumeFrom?.model ?? defaultModelFor(provider);
    const cost: SessionCost = resumeFrom
      ? { ...resumeFrom.cost }
      : { inputTokens: 0, outputTokens: 0, usd: 0 };
    const messages: ChatMessage[] = resumeFrom ? [...resumeFrom.messages] : [];
    if (resumeFrom) {
      const phases: HarnessPhase[] = ["chat", "research", "plan", "approved", "implement", "finish"];
      if (phases.includes(resumeFrom.phase)) harness.phase = resumeFrom.phase;
      harness.activeSkill = resumeFrom.activeSkill;
    }

    // Persist after every completed turn; mark in-flight turns interrupted
    // BEFORE the model runs so a crash never looks like a clean stop.
    const persistSession = (interrupted: boolean) => {
      try {
        saveSession(projectDir, {
          version: 1,
          sessionId,
          projectDir,
          createdAt: sessionCreatedAt,
          updatedAt: new Date().toISOString(),
          provider: provider!,
          model,
          preset: permissions.preset,
          phase: harness.phase,
          activeSkill: harness.activeSkill,
          workflowId: harness.workflowId,
          messages,
          cost: { ...cost },
          interrupted,
        });
      } catch {
        /* session persistence must never break the chat */
      }
    };

    printBanner({
      projectDir,
      model,
      provider,
      preset: permissions.preset,
      skipLogo: true,
      harness: describeHarness(harness),
      runId: harness.runId,
    });

    if ((opts.resume || opts.continueLast) && !resumeFrom) {
      printWarn("No saved session found for this project — starting fresh.");
    }
    if (resumeFrom) {
      printMuted(
        `  resumed session ${resumeFrom.sessionId} · ${resumeFrom.messages.length} messages · phase ${resumeFrom.phase}`
      );
      if (resumeFrom.interrupted) {
        printWarn(
          "Previous session ended mid-turn. The interrupted turn was NOT re-run — review the history and continue when ready."
        );
      }
      console.log();
    }

    while (true) {
      const input = (await question(rl, userPromptText())).trim();
      if (!input) continue;

      if (input.startsWith("/")) {
        const result = await handleSlash(rl, input, {
          permissions,
          harness,
          projectDir,
          messages,
          sessionPolicy,
          workingState,
          perf,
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
        if (result === "exit") {
          persistSession(false);
          harness.ledger?.end();
          return 0;
        }
        if (result?.prompt) {
          messages.push({ role: "user", content: result.prompt });
          persistSession(true);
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
              sessionPolicy,
              workingState,
              perf,
              cost,
            });
          } catch (err: any) {
            console.log();
            printError(err.message);
            console.log();
          }
          persistSession(false);
        } else {
          persistSession(false);
        }
        continue;
      }

      // Adaptive task routing for freeform prompts (slash commands remain overrides)
      let userContent = input;
      if (harness.phase === "chat") {
        const complexity = classifyTaskComplexity(input);
        workingState.complexity = complexity;
        const transition = beginAdaptiveWorkflow(
          projectDir,
          harness,
          complexity,
          input
        );
        workingState.currentPhase = harness.phase;
        sessionPolicy.scope = harness.scopeGlobs;
        sessionPolicy.branchPolicy.allowMainWrites = harness.allowMainWrites;
        printMuted(`  routing: ${describeComplexity(complexity)}`);
        if (transition.note) printMuted(`  ${transition.note}`);
        console.log();
        userContent = transition.prompt ?? input;
        harness.ledger?.record({
          kind: "session",
          decision: "ok",
          reason: `route:${complexity}`,
          note: transition.note.slice(0, 160),
        });
      }

      messages.push({ role: "user", content: userContent });
      persistSession(true);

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
          sessionPolicy,
          workingState,
          perf,
          cost,
        });
      } catch (err: any) {
        console.log();
        printError(err.message);
        console.log();
      }
      persistSession(false);
    }
  } finally {
    harness.ledger?.end();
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
  sessionPolicy: SessionPolicy;
  workingState: AgentWorkingState;
  perf: HarnessPerfMetrics;
  cost: SessionCost;
}): Promise<void> {
  process.stdout.write(spectrePromptText());
  ctx.perf.modelTurns += 1;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    // Deterministic compaction (no model call): fold oldest turns once the
    // conversation grows past budget. Recent turns stay verbatim.
    const compacted = compactInPlace(ctx.messages);
    if (compacted.compacted) {
      ctx.harness.ledger?.record({
        kind: "session",
        decision: "ok",
        reason: "context_compacted",
        note: `folded ${compacted.foldedCount} message(s)`,
      });
      printMuted(`  context compacted (${compacted.foldedCount} older message(s) summarized)\n`);
    }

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
    // P1-6: mechanically block Done claims when verify is red/incomplete.
    if (msg.content && !msg.toolCalls?.length) {
      const enforced = enforceDoneClaim(msg.content, ctx.harness.lastVerify);
      if (enforced.blocked) {
        msg.content = enforced.content;
        ctx.harness.ledger?.record({
          kind: "session",
          decision: "blocked",
          reason: "done_claim_blocked",
          note: (ctx.harness.lastVerify?.summary ?? "no verify").slice(0, 160),
        });
        printError("Done claim blocked — verify is not PASS");
      }
    }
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

  console.log(theme.warn("  (stopped: too many tool rounds)\n"));
}

async function executeToolCall(
  ctx: {
    rl: readline.Interface;
    messages: ChatMessage[];
    projectDir: string;
    permissions: PermissionManager;
    harness: HarnessState;
    sessionPolicy: SessionPolicy;
    workingState: AgentWorkingState;
    perf: HarnessPerfMetrics;
    provider: ProviderId;
    model: string;
  },
  tc: ToolCall
): Promise<void> {
  const name = tc.name as ToolName;
  const detail = toolDetail(name, tc.arguments);
  const decision = ctx.permissions.decide(name, detail);
  const effect = decision.effect;
  ctx.perf.toolCalls += 1;

  if (effect === "deny") {
    printToolDenied(
      name,
      [decision.riskLabel, decision.reason].filter(Boolean).join(" — ") || undefined
    );
    ctx.harness.ledger?.record({
      kind: "permission",
      tool: name,
      detail,
      decision: "deny",
      reason: decision.riskLabel ?? decision.reason,
    });
    ctx.messages.push({
      role: "tool",
      toolCallId: tc.id,
      name,
      content: `Permission denied for ${name}.${decision.reason ? " " + decision.reason : ""}`,
    });
    return;
  }

  if (effect === "ask") {
    ctx.perf.permissionPrompts += 1;
    ctx.harness.ledger?.record({
      kind: "permission",
      tool: name,
      detail,
      decision: "ask",
      reason: decision.riskLabel ?? decision.changeRisk ?? decision.reason,
    });
    const choice = await askPermission(ctx.rl, name, detail, {
      riskLabel: decision.riskLabel,
      reason: decision.reason,
    });
    if (choice === "reject") {
      ctx.harness.ledger?.record({
        kind: "permission",
        tool: name,
        detail,
        decision: "rejected",
        reason: decision.riskLabel,
      });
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
    ctx.harness.ledger?.record({
      kind: "permission",
      tool: name,
      detail,
      decision: "allow",
      reason: choice === "always" ? "session_always" : "once",
    });
  }

  printToolStart(name, detail);
  const result = await runToolAsync(name, tc.arguments, {
    provider: ctx.provider,
    model: ctx.model,
    projectDir: ctx.projectDir,
    harness: ctx.harness,
    workingState: ctx.workingState,
    perf: ctx.perf,
    sessionPolicy: ctx.sessionPolicy,
    // Chat already cleared ask/deny above — toolBash treats this as the floor override.
    permissionCleared: true,
  });

  // CCR: lazy tiers — small outputs stay direct; large get cache_id
  let modelContent = result.output;
  let ccrNote: string | undefined;
  if (!result.blocked && name !== "retrieve") {
    const ccr = compressToolOutput(name, result.output, {
      runDir: ctx.harness.ledger?.runDir,
      toolCallId: tc.id,
    });
    modelContent = ccr.compressed;
    ctx.perf.toolOutputBytes += ccr.originalBytes;
    ctx.perf.contextBytesAfterCompression += ccr.compressedBytes;
    if (ccr.cached && ccr.savingsRatio > 0.05) {
      printCcrNote(
        Math.round(ccr.savingsRatio * 100),
        ccr.kind,
        ccr.cacheId
      );
      ccrNote = `${ccr.kind} ${ccr.originalBytes}→${ccr.compressedBytes} id=${ccr.cacheId}`;
    }
  }

  // Compact working-state delta after writes/edits
  if ((name === "write" || name === "edit") && !result.blocked) {
    ctx.workingState.currentPhase = ctx.harness.phase;
    modelContent +=
      "\n\n---\nworking-state\n" + formatWorkingStateDelta(ctx.workingState);
  }

  if (result.blocked) {
    const reason = result.findings?.length
      ? `${result.findings.length} security finding(s)`
      : result.output.includes("PATH JAIL")
        ? "path jail"
        : result.output.includes("VALIDATE_PRE")
          ? "validate_pre"
          : "harness phase gate";
    printToolBlocked(reason);
    ctx.harness.ledger?.record({
      kind: "tool",
      tool: name,
      detail,
      decision: "blocked",
      reason,
      note: result.output.slice(0, 160),
    });
  } else if (!result.ok && name === "bash") {
    printToolWarn(name, "exited non-zero");
    ctx.harness.ledger?.record({
      kind: "tool",
      tool: name,
      detail,
      decision: "error",
      reason: "nonzero_exit",
      note: ccrNote,
    });
  } else {
    ctx.harness.ledger?.record({
      kind: "tool",
      tool: name,
      detail,
      decision: "ok",
      reason: ccrNote ? "ccr_compress" : undefined,
      note: ccrNote,
    });
  }

  ctx.messages.push({
    role: "tool",
    toolCallId: tc.id,
    name,
    content: modelContent,
  });
}

function toolDetail(name: ToolName, args: Record<string, unknown>): string {
  if (name === "bash") return String(args.command ?? "");
  if (name === "read" || name === "write" || name === "edit" || name === "scan") {
    return String(args.path ?? (name === "scan" ? "." : ""));
  }
  if (name === "grep") return String(args.pattern ?? "");
  if (name === "glob") return String(args.pattern ?? "");
  if (name === "retrieve") return String(args.cache_id ?? args.cacheId ?? "");
  return JSON.stringify(args);
}

async function handleSlash(
  rl: readline.Interface,
  input: string,
  ctx: {
    permissions: PermissionManager;
    harness: HarnessState;
    projectDir: string;
    messages: ChatMessage[];
    sessionPolicy: SessionPolicy;
    workingState: AgentWorkingState;
    perf: HarnessPerfMetrics;
    getProvider: () => ProviderId;
    setProvider: (p: ProviderId) => void;
    getModel: () => string;
    setModel: (m: string) => void;
    cost: SessionCost;
  }
): Promise<"exit" | { prompt?: string } | void> {
  const parts = input.slice(1).trim().split(/\s+/);
  const cmd = parts[0] ?? "";
  const rest = parts.slice(1);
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
    case "skills": {
      const all = loadSkills(ctx.projectDir);
      printSection("Skills", [
        ["active", ctx.harness.activeSkill ?? "none"],
        ...all.map((sk): [string, string] => [
          sk.name,
          `${sk.source}${sk.userInvocable ? " · /skill" : ""} — ${sk.description || "no description"}`,
        ]),
        ["tip", "/skill <name> activates · shared skills live in .agents/skills"],
      ]);
      return;
    }
    case "skill": {
      if (!arg) {
        printWarn("Usage: /skill <name>  (see /skills)");
        return;
      }
      const sk = getSkill(arg, ctx.projectDir);
      if (!sk) {
        printWarn(`Unknown skill '${arg}'. See /skills.`);
        return;
      }
      ctx.harness.activeSkill = sk.name;
      printPhase(`skill → ${sk.name} (${sk.source})`);
      return;
    }
    case "cost": {
      const c = ctx.cost;
      printSection("Session cost", [
        ["tokens in", String(c.inputTokens)],
        ["tokens out", String(c.outputTokens)],
        ["est. USD", `$${c.usd.toFixed(4)}`],
      ]);
      return;
    }
    case "perf": {
      printSection("Harness perf (local)", formatPerfReport(ctx.perf));
      return;
    }
    case "harness":
    case "phase": {
      printSection("Harness", [
        ["state", describeHarness(ctx.harness)],
        ["complexity", ctx.workingState.complexity ?? "n/a"],
        [
          "flow",
          "adaptive routing · slash overrides: /research → /plan → /approve → /implement → /finish",
        ],
        ["tip", "/chat returns to freeform (product writes allowed)"],
      ]);
      return;
    }
    case "chat": {
      ctx.harness.phase = "chat";
      ctx.harness.activeSkill = "spectre-orchestrator";
      ctx.harness.planApproved = false;
      ctx.harness.ledger?.setPhase("chat");
      ctx.harness.ledger?.record({ kind: "phase", decision: "ok", reason: "chat" });
      ctx.workingState.currentPhase = "chat";
      printPhase("phase → chat (freeform; still security-gated)");
      return;
    }
    case "workflow": {
      if (!arg) {
        printSection("Workflow", [
          ["workflow", ctx.harness.workflowId],
          ["policy", ctx.harness.policyVersion],
          ["run", ctx.harness.runId],
        ]);
        return;
      }
      const id = slugify(arg);
      ctx.harness.workflowId = id;
      ctx.sessionPolicy.workflowId = id;
      ctx.harness.ledger?.setWorkflowId(id);
      printPhase(`workflow → ${id}`);
      return;
    }
    case "scope": {
      if (!arg || arg === "clear") {
        ctx.harness.scopeGlobs = [];
        ctx.sessionPolicy.scope = [];
        printMuted("scope cleared (all paths allowed by other gates)");
        console.log();
        return;
      }
      const globs = arg.split(/\s+/).map(normalizeScopeGlob);
      ctx.harness.scopeGlobs = globs;
      ctx.sessionPolicy.scope = globs;
      printPhase(`scope → ${globs.join(", ")}`);
      ctx.harness.ledger?.record({
        kind: "session",
        decision: "ok",
        reason: "scope_set",
        note: globs.join(","),
      });
      return;
    }
    case "allow-main": {
      ctx.harness.allowMainWrites = true;
      ctx.sessionPolicy.branchPolicy.allowMainWrites = true;
      refreshBranchPolicy(ctx.sessionPolicy);
      printPhase(
        "allow-main ON — product writes permitted on main/master this session",
        "warn"
      );
      ctx.harness.ledger?.record({
        kind: "session",
        decision: "ok",
        reason: "allow_main",
      });
      return;
    }
    case "runs": {
      const runs = listRuns(ctx.projectDir, 8);
      console.log();
      if (runs.length === 0) {
        printMuted("No runs under .spectre/runs/");
        console.log();
        return;
      }
      console.log(`  ${statusDot("active")} ${theme.muted("recent runs")}`);
      for (const r of runs) {
        const mark =
          r.run_id === ctx.harness.runId ? statusDot("ok") : statusDot("idle");
        console.log(
          `  ${mark} ${r.run_id}  ${r.workflow_id}  ${theme.muted(r.policy_version)}  ${theme.muted(r.started_at)}`
        );
      }
      printMuted(`current ledger: .spectre/runs/${ctx.harness.runId}/`);
      console.log();
      return;
    }
    case "research": {
      const title = arg || "research";
      ctx.harness.specDir = ensureSpecDir(ctx.projectDir, title);
      ctx.harness.workflowId = slugify(title);
      ctx.sessionPolicy.workflowId = ctx.harness.workflowId;
      ctx.harness.ledger?.setWorkflowId(ctx.harness.workflowId);
      ctx.harness.phase = "research";
      ctx.harness.planApproved = false;
      ctx.harness.activeSkill = "spectre-research";
      ctx.harness.ledger?.setPhase("research");
      ctx.workingState.currentPhase = "research";
      ctx.workingState.complexity = "complex";
      printPhase(
        `phase → research  ·  workflow=${ctx.harness.workflowId}  ·  ${ctx.harness.specDir}`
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
      ctx.workingState.currentPhase = "plan";
      printPhase(`phase → plan  ·  ${ctx.harness.specDir}`);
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
      ctx.workingState.currentPhase = "approved";
      printPhase("plan approved — say /implement when ready to execute");
      return;
    }
    case "implement":
    case "go": {
      if (!ctx.harness.planApproved && ctx.harness.phase !== "implement") {
        printPhase(
          "Plan not approved yet. Review, then /approve — or /chat to freeform.",
          "warn"
        );
        return;
      }
      ctx.harness.phase = "implement";
      ctx.harness.activeSkill = "spectre-implement";
      ctx.workingState.currentPhase = "implement";
      printPhase("phase → implement");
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
      const full = rest.includes("--full") || /\b--full\b/.test(arg);
      ctx.harness.phase = "finish";
      ctx.harness.activeSkill = "spectre-finish";
      ctx.harness.ledger?.setPhase("finish");
      ctx.workingState.currentPhase = "finish";
      console.log();
      const plan = planVerification(ctx.workingState.changedFiles, { full });
      printMuted(
        full
          ? "running verify gate — full (scan + typecheck)…"
          : `running verify gate — ${plan.reason}…`
      );
      const t0 = Date.now();
      const evidence = full
        ? runVerify(ctx.projectDir, {})
        : runPlannedVerify(ctx.projectDir, plan);
      ctx.perf.verificationTimeMs += Date.now() - t0;
      if (plan.mode === "full" || full) ctx.perf.fullScans += 1;
      else ctx.perf.incrementalScans += 1;
      ctx.harness.lastVerify = evidence;
      ctx.harness.ledger?.recordVerify(evidence);
      ctx.workingState.verificationStatus = evidence.ok
        ? "pass"
        : evidence.incomplete
          ? "incomplete"
          : "fail";
      if (evidence.ok) {
        printOk("verify PASS");
        console.log();
      } else if (evidence.incomplete) {
        printError("verify INCOMPLETE — Done is not available");
        console.log(
          theme.muted(
            evidence.summary
              .split("\n")
              .map((l) => "  " + l)
              .join("\n")
          )
        );
        console.log();
      } else {
        printError("verify FAIL — do not claim done");
        console.log(
          theme.muted(
            evidence.summary
              .split("\n")
              .map((l) => "  " + l)
              .join("\n")
          )
        );
        console.log();
      }
      return {
        prompt:
          "Using spectre-finish.\n\n" +
          formatVerifyForPrompt(evidence) +
          "\n\nWrite a short Done report only if VERIFY PASS. " +
          "If VERIFY FAIL or VERIFY INCOMPLETE, list what to fix and stop — do not claim completion. " +
          "Do not push or open a PR unless I ask.",
      };
    }
    case "permissions":
    case "permission": {
      if (arg === "cautious" || arg === "balanced" || arg === "autopilot") {
        ctx.permissions.setPreset(arg);
        ctx.sessionPolicy.preset = arg;
        printPhase(`preset → ${arg}`);
        return;
      }
      printSection("Permissions", [
        ["current", ctx.permissions.preset],
        ["detail", PRESET_LABELS[ctx.permissions.preset]],
        ["change", "/permissions cautious|balanced|autopilot"],
      ]);
      return;
    }
    case "models":
    case "model": {
      if (arg) {
        const found = MODEL_CATALOG.find((m) => m.id === arg || m.displayName === arg);
        if (!found) {
          printPhase(`Unknown model '${arg}'. Try /models`, "warn");
          return;
        }
        if (!resolveAuth(found.provider)) {
          printPhase(
            `Provider '${found.provider}' not connected. /connect ${found.provider}`,
            "warn"
          );
          return;
        }
        ctx.setProvider(found.provider);
        ctx.setModel(found.id);
        printPhase(`model → ${found.provider}/${found.id}`);
        return;
      }
      console.log();
      console.log(`  ${statusDot("active")} ${theme.muted("models")}`);
      for (const m of MODEL_CATALOG) {
        const connected = !!resolveAuth(m.provider);
        const active =
          m.id === ctx.getModel() ? statusDot("ok") : statusDot("idle");
        const status = connected ? "" : theme.muted(" (not connected)");
        console.log(
          `  ${active} ${m.id}  ${theme.muted(m.displayName)}  $${m.inputPerMillion}/$${m.outputPerMillion} per 1M${status}`
        );
      }
      printMuted("switch: /models <model-id>");
      console.log();
      return;
    }
    case "connect": {
      const provider = (arg as ProviderId) || undefined;
      const p = await connectFlow(rl, provider);
      ctx.setProvider(p);
      ctx.setModel(defaultModelFor(p));
      printPhase(`connected ${p} · model ${ctx.getModel()}`);
      return;
    }
    case "disconnect": {
      const p = (arg as ProviderId) || ctx.getProvider();
      removeAuth(p);
      printMuted(`removed credentials for ${p}`);
      console.log();
      return;
    }
    case "status": {
      const auth = listAuth();
      printSection("Status", [
        ["provider", ctx.getProvider()],
        ["model", ctx.getModel()],
        ["preset", ctx.permissions.preset],
        ["harness", describeHarness(ctx.harness)],
        ["complexity", ctx.workingState.complexity ?? "n/a"],
        ["changed", String(ctx.workingState.changedFiles.length)],
        ["run", ctx.harness.runId],
        ["auth", auth.map((a) => a.provider).join(", ") || "(none stored)"],
      ]);
      return;
    }
    default:
      printPhase(`Unknown command /${cmd}. Try /help`, "warn");
  }
}

async function connectFlow(
  rl: readline.Interface,
  forced?: ProviderId
): Promise<ProviderId> {
  console.log();
  let provider: ProviderId = forced ?? "anthropic";
  if (!forced) {
    console.log(`  ${statusDot("active")} ${theme.accent("Connect a provider")}`);
    console.log(`  ${theme.brandBright("1")}  Anthropic`);
    console.log(`  ${theme.brandBright("2")}  OpenAI`);
    console.log(`  ${theme.brandBright("3")}  OpenAI-compatible (Gateway, Ollama, proxy)`);
    console.log();
    while (true) {
      const ans = (await question(rl, theme.muted("  choose › "))).trim();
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
    baseUrl =
      (
        await question(
          rl,
          theme.muted("  Base URL [http://localhost:11434/v1]: ")
        )
      ).trim() || "http://localhost:11434/v1";
  }

  const keyPrompt =
    provider === "openai-compatible"
      ? "  API key (optional for local, Enter to skip): "
      : "  API key: ";
  const apiKey = (await question(rl, theme.muted(keyPrompt))).trim();

  if (provider !== "openai-compatible" && !apiKey) {
    throw new Error("API key required");
  }

  saveAuth({
    provider,
    apiKey: apiKey || undefined,
    baseUrl,
    label: provider,
  });

  const check = resolveAuth(provider);
  if (!check) throw new Error("Failed to store credentials");
  return provider;
}
