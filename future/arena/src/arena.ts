import * as crypto from "crypto";
import * as readline from "readline";
import chalk from "chalk";
import { ProviderName } from "../../host-proxy/src/credentials";
import { ProviderAdapter, PROVIDER_CONFIGS } from "../../host-proxy/src/providers";
import { CredentialManager } from "../../host-proxy/src/credentials";
import { ScannerDaemon } from "../../scanner/src/daemon";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as crypto from "crypto";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ArenaResult {
  provider: ProviderName;
  model: string;
  code: string;
  responseMs: number;
  securityScore: number;        // 0–100
  criticalFindings: number;
  warningFindings: number;
  findings: Array<{ line: number; severity: string; title: string }>;
}

export interface ArenaOutcome {
  winner: ProviderName | "tie";
  results: [ArenaResult, ArenaResult];
  recommendation: string;
}

// ─── Security scorer ─────────────────────────────────────────────────────────

function scoreCode(
  criticalFindings: number,
  warningFindings: number,
  linesOfCode: number
): number {
  const base = 100;
  const critPenalty = criticalFindings * 25;
  const warnPenalty = warningFindings * 8;

  // Density bonus/penalty: fewer findings per 100 lines is better
  const density = linesOfCode > 0
    ? ((criticalFindings + warningFindings) / linesOfCode) * 100
    : 0;
  const densityPenalty = Math.min(density * 5, 20);

  return Math.max(0, base - critPenalty - warnPenalty - densityPenalty);
}

// ─── Arena runner ─────────────────────────────────────────────────────────────

export class ModelArena {
  private adapter: ProviderAdapter;
  private creds: CredentialManager;
  private tmpDir: string;

  constructor() {
    this.adapter = new ProviderAdapter();
    this.creds = new CredentialManager();
    this.tmpDir = path.join(os.tmpdir(), "spectre-arena");
    fs.mkdirSync(this.tmpDir, { recursive: true });
  }

  async run(
    prompt: string,
    providerA: ProviderName,
    providerB: ProviderName,
    systemPrompt?: string
  ): Promise<ArenaOutcome> {
    await this.creds.init();

    console.log();
    console.log(
      "  " + chalk.hex("#888780")("ARENA") +
      "   " + chalk.hex("#378ADD")(PROVIDER_CONFIGS[providerA].displayName) +
      "  vs  " + chalk.hex("#EF9F27")(PROVIDER_CONFIGS[providerB].displayName)
    );
    console.log("  " + chalk.hex("#5F5E5A")("─".repeat(56)));
    console.log();

    // Run both providers in parallel
    const spinner = this.startSpinner("Generating code from both providers");

    const [resultA, resultB] = await Promise.all([
      this.runProvider(providerA, prompt, systemPrompt),
      this.runProvider(providerB, prompt, systemPrompt),
    ]);

    this.stopSpinner(spinner, "Generation complete");

    // Scan both outputs
    const scanSpinner = this.startSpinner("Scanning outputs for security issues");

    const [scoredA, scoredB] = await Promise.all([
      this.scanAndScore(resultA, providerA),
      this.scanAndScore(resultB, providerB),
    ]);

    this.stopSpinner(scanSpinner, "Scanning complete");

    // Determine winner
    const outcome = this.pickWinner(scoredA, scoredB);

    // Render
    this.renderComparison(scoredA, scoredB, outcome);

    return outcome;
  }

  private async runProvider(
    provider: ProviderName,
    prompt: string,
    systemPrompt?: string
  ): Promise<{ provider: ProviderName; code: string; responseMs: number }> {
    const cred = await this.creds.retrieve(provider);
    if (!cred) {
      throw new Error(
        `${provider} not connected. Run \`spectre auth add ${provider}\` first.`
      );
    }

    const start = Date.now();
    const response = await this.adapter.call(cred, {
      prompt,
      systemPrompt,
      maxTokens: 2048,
    });

    return {
      provider,
      code: this.extractCode(response.content),
      responseMs: Date.now() - start,
    };
  }

  private async scanAndScore(
    result: { provider: ProviderName; code: string; responseMs: number },
    provider: ProviderName
  ): Promise<ArenaResult> {
    // Write code to temp file for scanning
    const tmpFile = path.join(
      this.tmpDir,
      `arena-${provider}-${crypto.randomBytes(4).toString("hex")}.ts`
    );
    fs.writeFileSync(tmpFile, result.code, "utf-8");

    const scanner = new ScannerDaemon(
      this.tmpDir,
      process.env.SPECTRE_RULES_PATH ?? path.join(__dirname, "../../scanner/rules"),
      path.join(this.tmpDir, `scan-${crypto.randomBytes(4).toString("hex")}.json`)
    );

    const scanResult = await scanner.scanFile(tmpFile);
    fs.unlinkSync(tmpFile);

    const criticalFindings = scanResult.findings.filter(
      (f) => f.severity === "critical"
    ).length;
    const warningFindings = scanResult.findings.filter(
      (f) => f.severity === "warning"
    ).length;
    const linesOfCode = result.code.split("\n").length;

    return {
      provider,
      model: PROVIDER_CONFIGS[provider].defaultModel,
      code: result.code,
      responseMs: result.responseMs,
      securityScore: scoreCode(criticalFindings, warningFindings, linesOfCode),
      criticalFindings,
      warningFindings,
      findings: scanResult.findings.map((f) => ({
        line: f.line,
        severity: f.severity,
        title: f.title,
      })),
    };
  }

  private pickWinner(
    a: ArenaResult,
    b: ArenaResult
  ): ArenaOutcome {
    const scoreDiff = a.securityScore - b.securityScore;
    const winner: ArenaOutcome["winner"] =
      scoreDiff > 5 ? a.provider :
      scoreDiff < -5 ? b.provider :
      "tie";

    let recommendation: string;
    if (winner === "tie") {
      const faster = a.responseMs < b.responseMs ? a.provider : b.provider;
      recommendation = `Both outputs have similar security quality. ${PROVIDER_CONFIGS[faster].displayName} was faster — consider using it for this type of task.`;
    } else {
      const winnerResult = winner === a.provider ? a : b;
      const loserResult = winner === a.provider ? b : a;
      recommendation =
        `${PROVIDER_CONFIGS[winner].displayName} produced safer code (score: ${winnerResult.securityScore} vs ${loserResult.securityScore}). ` +
        (loserResult.criticalFindings > 0
          ? `The other output had ${loserResult.criticalFindings} critical finding${loserResult.criticalFindings > 1 ? "s" : ""}.`
          : `The difference was ${Math.abs(scoreDiff)} security score points.`);
    }

    return { winner, results: [a, b], recommendation };
  }

  private renderComparison(
    a: ArenaResult,
    b: ArenaResult,
    outcome: ArenaOutcome
  ): void {
    console.log();

    const renderCol = (result: ArenaResult, color: (s: string) => string, isWinner: boolean) => {
      const scoreColor =
        result.securityScore >= 80 ? chalk.hex("#639922") :
        result.securityScore >= 50 ? chalk.hex("#EF9F27") :
        chalk.hex("#E24B4A");

      return [
        color(PROVIDER_CONFIGS[result.provider].displayName) +
          (isWinner ? chalk.hex("#1D9E75")(" ← winner") : ""),
        scoreColor(`${result.securityScore}/100`) + chalk.hex("#888780")(" security score"),
        chalk.hex("#888780")(`${result.responseMs}ms  ·  ${result.code.split("\n").length} lines`),
        result.criticalFindings > 0
          ? chalk.hex("#E24B4A")(`${result.criticalFindings} critical`)
          : chalk.hex("#639922")("no critical findings"),
        result.warningFindings > 0
          ? chalk.hex("#EF9F27")(`${result.warningFindings} warnings`)
          : chalk.hex("#639922")("no warnings"),
      ];
    };

    const aWins = outcome.winner === a.provider;
    const bWins = outcome.winner === b.provider;

    const colA = renderCol(a, chalk.hex("#378ADD"), aWins);
    const colB = renderCol(b, chalk.hex("#EF9F27"), bWins);

    console.log("  " + chalk.hex("#444441")("╭" + "─".repeat(28) + "┬" + "─".repeat(28) + "╮"));
    for (let i = 0; i < colA.length; i++) {
      console.log(
        "  " + chalk.hex("#444441")("│") +
        " " + colA[i].padEnd(28) +
        chalk.hex("#444441")("│") +
        " " + colB[i].padEnd(28) +
        chalk.hex("#444441")("│")
      );
    }
    console.log("  " + chalk.hex("#444441")("╰" + "─".repeat(28) + "┴" + "─".repeat(28) + "╯"));

    console.log();
    console.log(
      "  " + chalk.hex("#5DCAA5")("→ ") +
      chalk.hex("#888780")(outcome.recommendation)
    );
    console.log();
  }

  // ── Interactive arena prompt ──────────────────────────────────────────────

  static async promptArenaSetup(
    connectedProviders: ProviderName[]
  ): Promise<{ providerA: ProviderName; providerB: ProviderName } | null> {
    if (connectedProviders.length < 2) {
      console.log(
        chalk.hex("#E24B4A")("  Arena requires at least 2 connected providers.") +
        chalk.hex("#888780")(" Run `spectre auth add` to connect more.")
      );
      return null;
    }

    console.log();
    console.log("  " + chalk.hex("#888780")("Available providers:"));
    connectedProviders.forEach((p, i) => {
      console.log(
        "  " + chalk.hex("#5F5E5A")(`${i + 1}.`) +
        "  " + chalk.hex("#F1EFE8")(PROVIDER_CONFIGS[p].displayName)
      );
    });
    console.log();

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q: string) => new Promise<string>((res) => rl.question("  " + q, res));

    const aIdx = parseInt(await ask("Provider A (number): ")) - 1;
    const bIdx = parseInt(await ask("Provider B (number): ")) - 1;
    rl.close();

    const providerA = connectedProviders[aIdx];
    const providerB = connectedProviders[bIdx];

    if (!providerA || !providerB || providerA === providerB) {
      console.log(chalk.hex("#E24B4A")("  Invalid selection."));
      return null;
    }

    return { providerA, providerB };
  }

  private extractCode(response: string): string {
    const fenced = response.match(/```(?:\w+\n)?([\s\S]*?)```/);
    return fenced ? fenced[1].trim() : response.trim();
  }

  private startSpinner(msg: string): NodeJS.Timeout {
    const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
    let i = 0;
    process.stdout.write("  " + chalk.hex("#1D9E75")(frames[0]) + " " + chalk.hex("#888780")(msg));
    return setInterval(() => {
      process.stdout.write("\r  " + chalk.hex("#1D9E75")(frames[i++ % frames.length]) + " " + chalk.hex("#888780")(msg));
    }, 80);
  }

  private stopSpinner(timer: NodeJS.Timeout, msg: string): void {
    clearInterval(timer);
    process.stdout.write("\r  " + chalk.hex("#1D9E75")("✓") + " " + chalk.hex("#888780")(msg) + "\n");
  }
}

// ── Updated setup using key-driven select ─────────────────────────────────────
// Import this instead of the static method above for key-driven UX

export async function promptArenaSetupKeys(
  connectedProviders: ProviderName[]
): Promise<{ providerA: ProviderName; providerB: ProviderName } | null> {
  const { select } = await import("../../cli/src/keys");

  if (connectedProviders.length < 2) {
    const chalk = (await import("chalk")).default;
    console.log(chalk.hex("#E24B4A")("  Arena requires 2+ connected providers. Run `spectre auth add`."));
    return null;
  }

  const options = connectedProviders.map(p => ({
    label: PROVIDER_CONFIGS[p].displayName,
    hint: PROVIDER_CONFIGS[p].defaultModel,
    value: p,
  }));

  const providerA = await select(options, { title: "Provider A" });
  if (!providerA) return null;

  const providerB = await select(
    options.filter(o => o.value !== providerA),
    { title: "Provider B" }
  );
  if (!providerB) return null;

  return { providerA, providerB };
}
