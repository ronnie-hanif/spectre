import { execSync, spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SandboxConfig {
  projectDir: string;       // host path to the user's project
  sessionId: string;        // unique per-launch ID
  imageName: string;        // container image to use
  memoryMb: number;
  cpus: number;
  pidsLimit: number;
}

export interface SandboxHandle {
  containerId: string;
  sessionId: string;
  workspacePath: string;    // path inside container
  agentSocketPath: string;  // unix socket for agent ↔ host IPC
  kill: () => void;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const SANDBOX_IMAGE = "securecode-sandbox:latest";
const WORKSPACE_MOUNT = "/workspace";
const RULES_MOUNT = "/rules";
const RULES_HOST_PATH = path.join(__dirname, "../scanner/rules");
const SECCOMP_POLICY_PATH = path.join(__dirname, "seccomp-policy.json");
const SOCKET_DIR = "/tmp/securecode-sockets";

// ─── Main spawn function ───────────────────────────────────────────────────────

export async function spawnSandbox(
  projectDir: string,
  opts: Partial<SandboxConfig> = {}
): Promise<SandboxHandle> {
  const sessionId = crypto.randomBytes(8).toString("hex");
  const config: SandboxConfig = {
    projectDir: path.resolve(projectDir),
    sessionId,
    imageName: SANDBOX_IMAGE,
    memoryMb: opts.memoryMb ?? 512,
    cpus: opts.cpus ?? 1.0,
    pidsLimit: opts.pidsLimit ?? 64,
    ...opts,
  };

  ensurePrerequisites(config);

  const socketPath = path.join(SOCKET_DIR, `${sessionId}.sock`);
  fs.mkdirSync(SOCKET_DIR, { recursive: true });

  const containerId = launchContainer(config, socketPath);
  await waitForHealthCheck(containerId);
  installGitHooks(config.projectDir, containerId);

  return {
    containerId,
    sessionId,
    workspacePath: WORKSPACE_MOUNT,
    agentSocketPath: socketPath,
    kill: () => killContainer(containerId),
  };
}

// ─── Container launch ─────────────────────────────────────────────────────────

function launchContainer(config: SandboxConfig, socketPath: string): string {
  const args = buildDockerArgs(config, socketPath);

  // docker run returns the container ID on stdout
  const result = execSync(`docker run ${args.join(" ")}`, {
    encoding: "utf-8",
  }).trim();

  return result;
}

function buildDockerArgs(config: SandboxConfig, socketPath: string): string[] {
  return [
    // Run detached, remove on exit
    "--detach",
    "--rm",

    // ── Identity ──────────────────────────────────────────────────────────────
    `--name securecode-${config.sessionId}`,

    // ── Network isolation ─────────────────────────────────────────────────────
    // No network at all. The agent calls the LLM API through the host
    // daemon via the unix socket, never directly from the container.
    "--network none",

    // ── Filesystem ────────────────────────────────────────────────────────────
    // Root filesystem is read-only. Only /workspace and /tmp are writable.
    "--read-only",
    `--volume ${config.projectDir}:${WORKSPACE_MOUNT}:rw`,
    `--volume ${RULES_HOST_PATH}:${RULES_MOUNT}:ro`,
    // Writable tmpfs for /tmp (scanner scratch space, no persistence)
    "--tmpfs /tmp:rw,noexec,nosuid,size=64m",
    // Agent socket dir
    `--volume ${SOCKET_DIR}:/sockets:rw`,

    // ── Capabilities ──────────────────────────────────────────────────────────
    // Drop everything, add nothing.
    "--cap-drop ALL",
    "--no-new-privileges",

    // ── Syscall filtering (seccomp) ───────────────────────────────────────────
    // Custom profile blocks exec, mount, ptrace, clone(NEWNS), and
    // a handful of other syscalls that could be used for container escape.
    `--security-opt seccomp=${SECCOMP_POLICY_PATH}`,

    // ── Resource limits ───────────────────────────────────────────────────────
    `--memory ${config.memoryMb}m`,
    `--memory-swap ${config.memoryMb}m`, // no swap
    `--cpus ${config.cpus}`,
    `--pids-limit ${config.pidsLimit}`,

    // ── User ──────────────────────────────────────────────────────────────────
    // Never run as root inside the container
    "--user 1000:1000",

    // ── Environment ───────────────────────────────────────────────────────────
    // No secrets, no credentials. The agent gets a session token only.
    `--env SECURECODE_SESSION=${config.sessionId}`,
    `--env WORKSPACE=${WORKSPACE_MOUNT}`,
    // Explicitly unset anything that might leak from the host
    "--env HOME=/tmp",
    "--env PATH=/usr/local/bin:/usr/bin:/bin",

    // ── Image ─────────────────────────────────────────────────────────────────
    config.imageName,

    // ── Entrypoint args ───────────────────────────────────────────────────────
    // The container runs the agent process + scanner daemon
    "start-agent",
    "--socket /sockets/$(SECURECODE_SESSION).sock",
  ];
}

// ─── Health check ─────────────────────────────────────────────────────────────

async function waitForHealthCheck(
  containerId: string,
  timeoutMs = 5000
): Promise<void> {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    try {
      const status = execSync(
        `docker inspect --format='{{.State.Health.Status}}' ${containerId}`,
        { encoding: "utf-8" }
      ).trim();

      if (status === "healthy") return;
      if (status === "unhealthy") {
        const logs = execSync(`docker logs --tail 20 ${containerId}`, {
          encoding: "utf-8",
        });
        throw new Error(`Container unhealthy. Logs:\n${logs}`);
      }
    } catch (e: any) {
      if (e.message.includes("unhealthy")) throw e;
    }

    await sleep(200);
  }

  throw new Error(`Sandbox health check timed out after ${timeoutMs}ms`);
}

// ─── Git hook installation ────────────────────────────────────────────────────

function installGitHooks(projectDir: string, containerId: string): void {
  const gitDir = path.join(projectDir, ".git");
  if (!fs.existsSync(gitDir)) return;

  const hooksDir = path.join(gitDir, "hooks");
  fs.mkdirSync(hooksDir, { recursive: true });

  // Pre-commit hook: runs secret scanner inside container before every commit
  const preCommitHook = `#!/bin/sh
# Installed by SecureCode — do not remove
docker exec ${containerId} scan-secrets --staged --fail-on-detect
`;

  const hookPath = path.join(hooksDir, "pre-commit");
  fs.writeFileSync(hookPath, preCommitHook, { mode: 0o755 });
}

// ─── Teardown ─────────────────────────────────────────────────────────────────

function killContainer(containerId: string): void {
  try {
    execSync(`docker stop ${containerId}`, { stdio: "ignore" });
  } catch {
    execSync(`docker kill ${containerId}`, { stdio: "ignore" });
  }
}

// ─── Prerequisites check ──────────────────────────────────────────────────────

function ensurePrerequisites(config: SandboxConfig): void {
  // Docker running
  try {
    execSync("docker info", { stdio: "ignore" });
  } catch {
    throw new Error(
      "Docker is not running. SecureCode requires Docker to create an isolated sandbox."
    );
  }

  // Image exists (or pull it)
  try {
    execSync(`docker image inspect ${config.imageName}`, { stdio: "ignore" });
  } catch {
    console.log(`Pulling sandbox image ${config.imageName}...`);
    execSync(`docker pull ${config.imageName}`, { stdio: "inherit" });
  }

  // Project dir exists
  if (!fs.existsSync(config.projectDir)) {
    throw new Error(`Project directory not found: ${config.projectDir}`);
  }

  // Seccomp policy exists
  if (!fs.existsSync(SECCOMP_POLICY_PATH)) {
    throw new Error(`Seccomp policy not found: ${SECCOMP_POLICY_PATH}`);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((res) => setTimeout(res, ms));
}
