import * as net from "net";
import * as fs from "fs";
import * as path from "path";
import { ScannerDaemon, Finding, ScanResult } from "../../scanner/src/daemon";

// ─── IPC Protocol ─────────────────────────────────────────────────────────────
// All messages are newline-delimited JSON over a Unix socket.
// The agent NEVER makes outbound network calls — all LLM traffic goes
// through the host proxy via this socket.

export type AgentMessageType =
  | "generate"          // host → agent: generate code for a prompt
  | "fix"               // host → agent: fix a specific finding
  | "scan_result"       // agent → host: findings for a file
  | "generate_result"   // agent → host: generated code + findings
  | "status"            // agent → host: current sandbox health
  | "error";

export interface AgentMessage {
  id: string;
  type: AgentMessageType;
  payload: unknown;
}

export interface GenerateRequest {
  prompt: string;
  context?: string;    // surrounding code for in-file edits
  file?: string;       // target file path (relative to workspace)
}

export interface GenerateResult {
  code: string;
  file: string;
  findings: Finding[];
  blockedBy?: string;  // set if a critical finding prevented write
}

export interface FixRequest {
  findingId: string;
  file: string;
  line: number;
  fixPrompt: string;
}

// ─── Agent server ─────────────────────────────────────────────────────────────

export class AgentServer {
  private server: net.Server;
  private socketPath: string;
  private workspace: string;
  private scanner: ScannerDaemon;
  private scanResultsPath: string;

  constructor(socketPath: string, workspace: string, scanResultsPath: string) {
    this.socketPath = socketPath;
    this.workspace = workspace;
    this.scanResultsPath = scanResultsPath;

    this.scanner = new ScannerDaemon(
      workspace,
      "/rules",
      scanResultsPath
    );

    this.server = net.createServer((socket) => this.handleConnection(socket));
  }

  start(): void {
    // Clean up stale socket file
    if (fs.existsSync(this.socketPath)) fs.unlinkSync(this.socketPath);

    this.scanner.on("scan", (result: ScanResult) => {
      // When the scanner finds something, broadcast to all connected clients
      this.broadcast({
        id: crypto.randomUUID(),
        type: "scan_result",
        payload: result,
      });
    });

    this.scanner.start();

    this.server.listen(this.socketPath, () => {
      fs.chmodSync(this.socketPath, 0o600);
      console.error(`[spectre-agent] listening on ${this.socketPath}`);
    });
  }

  stop(): void {
    this.server.close();
    this.scanner.stop();
    if (fs.existsSync(this.socketPath)) fs.unlinkSync(this.socketPath);
  }

  // ── Connection handler ────────────────────────────────────────────────────

  private connections = new Set<net.Socket>();

  private handleConnection(socket: net.Socket): void {
    this.connections.add(socket);
    socket.on("close", () => this.connections.delete(socket));

    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf-8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg: AgentMessage = JSON.parse(line);
          this.handleMessage(msg, socket).catch((err) => {
            this.send(socket, {
              id: msg.id,
              type: "error",
              payload: { message: err.message },
            });
          });
        } catch {
          // malformed message — ignore
        }
      }
    });
  }

  // ── Message router ────────────────────────────────────────────────────────

  private async handleMessage(msg: AgentMessage, socket: net.Socket): Promise<void> {
    switch (msg.type) {
      case "generate":
        await this.handleGenerate(msg, socket);
        break;
      case "fix":
        await this.handleFix(msg, socket);
        break;
      case "status":
        this.send(socket, {
          id: msg.id,
          type: "status",
          payload: {
            session: process.env.SECURECODE_SESSION,
            workspace: this.workspace,
            findings: this.scanner.getAllFindings().length,
            criticalFindings: this.scanner.getAllFindings().filter(
              (f) => f.severity === "critical"
            ).length,
            sandboxConstraints: {
              networkDisabled: true,
              execBlocked: true,
              readOnlyRootfs: true,
              user: "1000:1000",
            },
          },
        });
        break;
    }
  }

  // ── Generate handler ──────────────────────────────────────────────────────
  // The agent doesn't call the LLM directly — it sends the request back
  // through the socket to the host proxy, which makes the actual API call.
  // This keeps all network access on the host side.

  private async handleGenerate(msg: AgentMessage, socket: net.Socket): Promise<void> {
    const req = msg.payload as GenerateRequest;

    // Step 1: Forward to host proxy for LLM generation
    // (The host proxy will echo back a "generate_result" message with the code)
    // This is done by re-emitting the message — the host daemon handles the actual call
    this.send(socket, {
      id: msg.id,
      type: "generate",        // echoed back — host proxy picks this up
      payload: {
        ...req,
        // Inject security context into the prompt
        systemContext: buildSecuritySystemPrompt(),
      },
    });
  }

  // ── Fix handler ───────────────────────────────────────────────────────────

  private async handleFix(msg: AgentMessage, socket: net.Socket): Promise<void> {
    const req = msg.payload as FixRequest;
    const filePath = path.join(this.workspace, req.file);

    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${req.file}`);
    }

    const fileContent = fs.readFileSync(filePath, "utf-8");

    // Forward to host for LLM-assisted fix
    this.send(socket, {
      id: msg.id,
      type: "generate",
      payload: {
        prompt: req.fixPrompt,
        context: fileContent,
        file: req.file,
        systemContext: buildSecuritySystemPrompt(),
        mode: "fix",
        findingId: req.findingId,
        targetLine: req.line,
      },
    });
  }

  // ── Write gatekeeper ─────────────────────────────────────────────────────
  // Called after the host proxy returns generated code.
  // Scans before writing — if critical findings exist, blocks the write.

  async writeAndScan(
    relativeFilePath: string,
    code: string
  ): Promise<GenerateResult> {
    const filePath = path.join(this.workspace, relativeFilePath);
    const dir = path.dirname(filePath);

    fs.mkdirSync(dir, { recursive: true });

    // Write to a temp file first, scan it, then decide whether to commit
    const tempPath = filePath + ".spectre-tmp";
    fs.writeFileSync(tempPath, code, "utf-8");

    const scanResult = await this.scanner.scanFile(tempPath);
    const criticalFindings = scanResult.findings.filter(
      (f) => f.severity === "critical"
    );

    if (criticalFindings.length > 0) {
      // Don't commit the file — return findings to user for resolution
      fs.unlinkSync(tempPath);
      return {
        code,
        file: relativeFilePath,
        findings: scanResult.findings,
        blockedBy: criticalFindings.map((f) => f.title).join(", "),
      };
    }

    // Safe to write
    fs.renameSync(tempPath, filePath);
    return {
      code,
      file: relativeFilePath,
      findings: scanResult.findings,
    };
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private send(socket: net.Socket, msg: AgentMessage): void {
    socket.write(JSON.stringify(msg) + "\n");
  }

  private broadcast(msg: AgentMessage): void {
    for (const socket of this.connections) {
      this.send(socket, msg);
    }
  }
}

// ─── Security system prompt injected into every LLM call ─────────────────────

function buildSecuritySystemPrompt(): string {
  return `You are a security-aware coding assistant running inside Spectre, a secure coding harness.

RULES — always follow these, no exceptions:
1. Never write secrets, API keys, passwords, or tokens directly in code. Always use environment variables (process.env.KEY_NAME).
2. Always use parameterized queries or ORMs — never string-interpolate user input into SQL.
3. Validate and sanitize all user inputs before using them.
4. Use bcrypt or argon2 for password hashing — never plain SHA or MD5.
5. Always set security headers (Content-Security-Policy, X-Frame-Options, HSTS) in HTTP responses.
6. Never use eval(), new Function(), or dynamic require() with user-controlled input.
7. Use HTTPS-only URLs for external requests.
8. Add .gitignore entries for any .env files you create.

When you generate code that has security implications, briefly explain the security choice you made.`;
}

// ─── CLI entrypoint ───────────────────────────────────────────────────────────

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = (flag: string) => {
    const i = args.indexOf(flag);
    return i !== -1 ? args[i + 1] : undefined;
  };

  const socketPath = get("--socket") ?? `/sockets/${process.env.SECURECODE_SESSION}.sock`;
  const workspace = get("--workspace") ?? process.env.WORKSPACE ?? "/workspace";
  const scannerOutput = get("--scanner-output") ?? "/tmp/scan-results.json";

  const agent = new AgentServer(socketPath, workspace, scannerOutput);
  agent.start();

  process.on("SIGTERM", () => agent.stop());
  process.on("SIGINT", () => agent.stop());
}
