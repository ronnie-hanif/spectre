import * as net from "net";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { CredentialManager, ProviderName } from "./credentials";
import { ProviderAdapter, PROVIDER_CONFIGS } from "./providers";
import { startOAuthFlow } from "./oauth";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface HostProxyConfig {
  socketPath: string;
  logDir: string;
  maxTokensPerSession: number;
  rateLimitRpm: number;
  preferredProvider?: ProviderName;
  preferredModel?: string;
}

interface CallLog {
  id: string;
  sessionId: string;
  timestamp: string;
  provider: ProviderName;
  model: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  file?: string;
  blocked: boolean;
  blockReason?: string;
}

// ─── Host proxy ───────────────────────────────────────────────────────────────

export class HostProxy {
  private config: HostProxyConfig;
  private creds: CredentialManager;
  private adapter: ProviderAdapter;
  private callLog: CallLog[] = [];
  private requestTimestamps: number[] = [];
  private sessionTokensUsed = 0;

  constructor(config: HostProxyConfig) {
    this.config = config;
    this.creds = new CredentialManager();
    this.adapter = new ProviderAdapter();
    fs.mkdirSync(config.logDir, { recursive: true });
  }

  async init(): Promise<void> {
    await this.creds.init();
  }

  // ── Connect to agent socket ───────────────────────────────────────────────

  connect(): void {
    const tryConnect = () => {
      const socket = net.createConnection(this.config.socketPath);

      socket.on("connect", () => {
        console.log("[spectre-proxy] connected to agent");
      });

      socket.on("error", () => {
        setTimeout(tryConnect, 1000);
      });

      socket.on("close", () => {
        console.log("[spectre-proxy] agent disconnected");
      });

      let buffer = "";
      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf-8");
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.type === "generate") {
              this.handleGenerateRequest(msg, socket).catch((err) => {
                this.send(socket, {
                  id: msg.id,
                  type: "error",
                  payload: { message: err.message },
                });
              });
            }
          } catch {}
        }
      });
    };

    tryConnect();
  }

  // ── Generate request handler ──────────────────────────────────────────────

  private async handleGenerateRequest(
    msg: any,
    socket: net.Socket
  ): Promise<void> {
    const callId = crypto.randomUUID();
    const start = Date.now();
    const payload = msg.payload;

    // Rate limit
    const now = Date.now();
    this.requestTimestamps = this.requestTimestamps.filter(
      (t) => now - t < 60_000
    );
    if (this.requestTimestamps.length >= this.config.rateLimitRpm) {
      this.send(socket, {
        id: msg.id,
        type: "error",
        payload: { message: "Rate limit exceeded — please wait a moment." },
      });
      return;
    }
    this.requestTimestamps.push(now);

    // Token budget
    if (this.sessionTokensUsed >= this.config.maxTokensPerSession) {
      this.send(socket, {
        id: msg.id,
        type: "error",
        payload: { message: "Session token budget exhausted. Start a new session." },
      });
      return;
    }

    // Resolve provider — use preferred if set, else first connected
    const provider = await this.resolveProvider();
    if (!provider) {
      this.send(socket, {
        id: msg.id,
        type: "error",
        payload: {
          message:
            "No AI provider connected. Run `spectre auth add` to connect one.",
        },
      });
      return;
    }

    const cred = await this.creds.retrieve(provider);
    if (!cred) {
      this.send(socket, {
        id: msg.id,
        type: "error",
        payload: { message: `Credentials for ${provider} not found. Reconnect with \`spectre auth add ${provider}\`` },
      });
      return;
    }

    const model =
      this.config.preferredModel ??
      payload.model ??
      PROVIDER_CONFIGS[provider].defaultModel;

    // Sanitize
    const prompt = sanitizePrompt(payload.prompt ?? "");
    const context = payload.context ? sanitizeContext(payload.context) : undefined;
    const fullPrompt = context
      ? `Here is the current file content:\n\`\`\`\n${context}\n\`\`\`\n\n${prompt}`
      : prompt;

    let response: any;
    try {
      response = await this.adapter.call(cred, {
        prompt: fullPrompt,
        systemPrompt: payload.systemContext,
        model,
        maxTokens: 4096,
      });
    } catch (err: any) {
      this.logCall({
        id: callId,
        sessionId: process.env.SPECTRE_SESSION ?? "unknown",
        timestamp: new Date().toISOString(),
        provider,
        model,
        inputTokens: 0,
        outputTokens: 0,
        durationMs: Date.now() - start,
        file: payload.file,
        blocked: true,
        blockReason: err.message,
      });
      throw err;
    }

    this.sessionTokensUsed += response.inputTokens + response.outputTokens;

    this.logCall({
      id: callId,
      sessionId: process.env.SPECTRE_SESSION ?? "unknown",
      timestamp: new Date().toISOString(),
      provider,
      model: response.model,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
      durationMs: Date.now() - start,
      file: payload.file,
      blocked: false,
    });

    this.send(socket, {
      id: msg.id,
      type: "generate_result",
      payload: {
        code: extractCode(response.content),
        fullResponse: response.content,
        file: payload.file,
        provider,
        model: response.model,
      },
    });
  }

  // ── Provider resolution ───────────────────────────────────────────────────

  private async resolveProvider(): Promise<ProviderName | null> {
    if (this.config.preferredProvider) {
      const cred = await this.creds.retrieve(this.config.preferredProvider);
      if (cred) return this.config.preferredProvider;
    }
    const connected = await this.creds.listConnected();
    return connected[0] ?? null;
  }

  // ── Auth management (called from CLI) ─────────────────────────────────────

  async addProvider(
    provider: ProviderName,
    method: "byok" | "oauth",
    apiKey?: string
  ): Promise<void> {
    if (method === "oauth") {
      await startOAuthFlow(provider, this.creds);
    } else {
      if (!apiKey) throw new Error("API key required for BYOK");
      await this.creds.store({ provider, method: "byok", apiKey });
      console.log(`[spectre] ${provider} connected via BYOK`);
    }
  }

  async removeProvider(provider: ProviderName): Promise<void> {
    await this.creds.delete(provider);
    console.log(`[spectre] ${provider} disconnected`);
  }

  async listProviders(): Promise<ProviderName[]> {
    return this.creds.listConnected();
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private logCall(entry: CallLog): void {
    this.callLog.push(entry);
    const logPath = path.join(
      this.config.logDir,
      `${new Date().toISOString().slice(0, 10)}.jsonl`
    );
    fs.appendFileSync(logPath, JSON.stringify(entry) + "\n");
  }

  getSessionStats() {
    return {
      totalCalls: this.callLog.length,
      tokensUsed: this.sessionTokensUsed,
      blockedCalls: this.callLog.filter((l) => l.blocked).length,
    };
  }

  private send(socket: net.Socket, msg: object): void {
    socket.write(JSON.stringify(msg) + "\n");
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sanitizePrompt(prompt: string): string {
  return prompt
    .replace(/\bignore (all |previous |above )?instructions?\b/gi, "[filtered]")
    .replace(/\byou are now\b/gi, "[filtered]")
    .slice(0, 8000);
}

function sanitizeContext(context: string): string {
  return context
    .replace(/sk-ant-[a-zA-Z0-9\-_]{20,}/g, "[REDACTED]")
    .replace(/sk-[a-zA-Z0-9]{40,}/g, "[REDACTED]")
    .replace(/AKIA[0-9A-Z]{16}/g, "[REDACTED]")
    .replace(/gh[pousr]_[A-Za-z0-9_]{36,}/g, "[REDACTED]")
    .slice(0, 32_000);
}

function extractCode(response: string): string {
  const fenced = response.match(/```(?:\w+\n)?([\s\S]*?)```/);
  return fenced ? fenced[1].trim() : response.trim();
}
