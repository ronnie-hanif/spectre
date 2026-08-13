import { execSync, spawnSync } from "child_process";
import * as os from "os";
import * as crypto from "crypto";

// ─── Types ────────────────────────────────────────────────────────────────────

export type AuthMethod = "byok" | "oauth";
export type ProviderName =
  | "anthropic"
  | "openai"
  | "gemini"
  | "mistral"
  | "copilot"
  | "ollama"
  | "vercel-gateway";

export interface ProviderCredential {
  provider: ProviderName;
  method: AuthMethod;
  // BYOK
  apiKey?: string;
  baseUrl?: string;
  // OAuth
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;     // unix ms
  scopes?: string[];
}

export interface StoredCredential {
  provider: ProviderName;
  method: AuthMethod;
  encryptedPayload: string;   // AES-256-GCM encrypted JSON
  iv: string;
  authTag: string;
  storedAt: string;
}

// ─── Keychain service name ────────────────────────────────────────────────────

const SERVICE = "io.spectre.credentials";
const ENCRYPTION_KEY_ACCOUNT = "spectre-encryption-key";

// ─── Credential manager ───────────────────────────────────────────────────────

export class CredentialManager {
  private platform: "darwin" | "win32" | "linux";
  private encryptionKey: Buffer | null = null;

  constructor() {
    this.platform = os.platform() as any;
  }

  // ── Initialization ────────────────────────────────────────────────────────
  // Generates or retrieves a per-machine AES-256 encryption key from the OS
  // keychain. All credentials are encrypted with this key before storage.

  async init(): Promise<void> {
    try {
      const existing = await this.keychainGet(
        SERVICE,
        ENCRYPTION_KEY_ACCOUNT
      );
      this.encryptionKey = Buffer.from(existing, "hex");
    } catch {
      // First run — generate a new key and store it
      const key = crypto.randomBytes(32);
      await this.keychainSet(
        SERVICE,
        ENCRYPTION_KEY_ACCOUNT,
        key.toString("hex")
      );
      this.encryptionKey = key;
    }
  }

  // ── Store credential ──────────────────────────────────────────────────────

  async store(cred: ProviderCredential): Promise<void> {
    if (!this.encryptionKey) await this.init();

    const plaintext = JSON.stringify(cred);
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(
      "aes-256-gcm",
      this.encryptionKey!,
      iv
    );

    const encrypted = Buffer.concat([
      cipher.update(plaintext, "utf-8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    const stored: StoredCredential = {
      provider: cred.provider,
      method: cred.method,
      encryptedPayload: encrypted.toString("hex"),
      iv: iv.toString("hex"),
      authTag: authTag.toString("hex"),
      storedAt: new Date().toISOString(),
    };

    await this.keychainSet(
      SERVICE,
      `spectre-${cred.provider}`,
      JSON.stringify(stored)
    );
  }

  // ── Retrieve credential ───────────────────────────────────────────────────

  async retrieve(provider: ProviderName): Promise<ProviderCredential | null> {
    if (!this.encryptionKey) await this.init();

    let raw: string;
    try {
      raw = await this.keychainGet(SERVICE, `spectre-${provider}`);
    } catch {
      return null;
    }

    const stored: StoredCredential = JSON.parse(raw);

    const iv = Buffer.from(stored.iv, "hex");
    const authTag = Buffer.from(stored.authTag, "hex");
    const encrypted = Buffer.from(stored.encryptedPayload, "hex");

    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      this.encryptionKey!,
      iv
    );
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString("utf-8");

    const cred: ProviderCredential = JSON.parse(plaintext);

    // Auto-refresh OAuth tokens if near expiry (< 5 min)
    if (
      cred.method === "oauth" &&
      cred.expiresAt &&
      Date.now() > cred.expiresAt - 5 * 60 * 1000
    ) {
      return this.refreshOAuthToken(cred);
    }

    return cred;
  }

  // ── Delete credential ─────────────────────────────────────────────────────

  async delete(provider: ProviderName): Promise<void> {
    await this.keychainDelete(SERVICE, `spectre-${provider}`);
  }

  // ── List stored providers ─────────────────────────────────────────────────

  async listConnected(): Promise<ProviderName[]> {
    const providers: ProviderName[] = [
      "anthropic", "openai", "gemini", "mistral", "copilot", "ollama", "vercel-gateway",
    ];
    const connected: ProviderName[] = [];
    for (const p of providers) {
      const cred = await this.retrieve(p);
      if (cred) connected.push(p);
    }
    return connected;
  }

  // ── OAuth token refresh ───────────────────────────────────────────────────

  private async refreshOAuthToken(
    cred: ProviderCredential
  ): Promise<ProviderCredential | null> {
    if (!cred.refreshToken) return null;

    const config = OAUTH_CONFIGS[cred.provider];
    if (!config) return null;

    const params = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: cred.refreshToken,
      client_id: config.clientId,
    });

    const res = await fetch(config.tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    });

    if (!res.ok) return null;

    const data = await res.json();

    const refreshed: ProviderCredential = {
      ...cred,
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? cred.refreshToken,
      expiresAt: Date.now() + data.expires_in * 1000,
    };

    await this.store(refreshed);
    return refreshed;
  }

  // ── OS keychain backends ──────────────────────────────────────────────────

  private async keychainSet(
    service: string,
    account: string,
    value: string
  ): Promise<void> {
    if (this.platform === "darwin") {
      // macOS: security add-generic-password
      try {
        execSync(
          `security delete-generic-password -s "${service}" -a "${account}" 2>/dev/null || true`
        );
      } catch {}
      execSync(
        `security add-generic-password -s "${service}" -a "${account}" -w "${value.replace(/"/g, '\\"')}"`
      );
    } else if (this.platform === "win32") {
      // Windows: PowerShell Credential Manager
      const ps = `
        $cred = [System.Net.NetworkCredential]::new("${account}", "${value}")
        [Windows.Security.Credentials.PasswordVault]::new().Add(
          [Windows.Security.Credentials.PasswordCredential]::new("${service}", "${account}", "${value}")
        )
      `;
      spawnSync("powershell", ["-Command", ps], { encoding: "utf-8" });
    } else {
      // Linux: libsecret via secret-tool
      const proc = spawnSync(
        "secret-tool",
        ["store", "--label", `${service}:${account}`, "service", service, "account", account],
        { input: value, encoding: "utf-8" }
      );
      if (proc.status !== 0) {
        throw new Error(`secret-tool store failed: ${proc.stderr}`);
      }
    }
  }

  private async keychainGet(
    service: string,
    account: string
  ): Promise<string> {
    if (this.platform === "darwin") {
      const result = execSync(
        `security find-generic-password -s "${service}" -a "${account}" -w`,
        { encoding: "utf-8" }
      ).trim();
      return result;
    } else if (this.platform === "win32") {
      const ps = `
        $vault = [Windows.Security.Credentials.PasswordVault]::new()
        $cred = $vault.Retrieve("${service}", "${account}")
        $cred.RetrievePassword()
        Write-Output $cred.Password
      `;
      const result = spawnSync("powershell", ["-Command", ps], {
        encoding: "utf-8",
      });
      if (result.status !== 0) throw new Error("not found");
      return result.stdout.trim();
    } else {
      const result = spawnSync(
        "secret-tool",
        ["lookup", "service", service, "account", account],
        { encoding: "utf-8" }
      );
      if (result.status !== 0) throw new Error("not found");
      return result.stdout.trim();
    }
  }

  private async keychainDelete(
    service: string,
    account: string
  ): Promise<void> {
    if (this.platform === "darwin") {
      execSync(
        `security delete-generic-password -s "${service}" -a "${account}" 2>/dev/null || true`
      );
    } else if (this.platform === "win32") {
      const ps = `
        $vault = [Windows.Security.Credentials.PasswordVault]::new()
        try { $vault.Remove($vault.Retrieve("${service}", "${account}")) } catch {}
      `;
      spawnSync("powershell", ["-Command", ps]);
    } else {
      spawnSync("secret-tool", [
        "clear", "service", service, "account", account,
      ]);
    }
  }
}

// ─── OAuth configurations ─────────────────────────────────────────────────────

export interface OAuthConfig {
  clientId: string;
  authEndpoint: string;
  tokenEndpoint: string;
  scopes: string[];
  redirectUri: string;
}

export const OAUTH_CONFIGS: Partial<Record<ProviderName, OAuthConfig>> = {
  gemini: {
    clientId: process.env.SPECTRE_GOOGLE_CLIENT_ID ?? "",
    authEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    scopes: ["https://www.googleapis.com/auth/generative-language"],
    redirectUri: "http://localhost:9004/oauth/callback",
  },
  copilot: {
    clientId: process.env.SPECTRE_GITHUB_CLIENT_ID ?? "Ov23liXXXXXXXXXXXXXX",
    authEndpoint: "https://github.com/login/oauth/authorize",
    tokenEndpoint: "https://github.com/login/oauth/access_token",
    scopes: ["copilot"],
    redirectUri: "http://localhost:9004/oauth/callback",
  },
};

// ─── Vercel Gateway credential helpers ───────────────────────────────────────

import * as fs from "fs";
import * as path from "path";

// Detect if this project is linked to a Vercel project
// (i.e. .vercel/project.json exists from `vercel link`)
export function isVercelLinked(projectDir: string = process.cwd()): boolean {
  return fs.existsSync(path.join(projectDir, ".vercel", "project.json"));
}

// Read team/project info from .vercel/project.json
export function getVercelProjectInfo(projectDir: string = process.cwd()): {
  projectId?: string; orgId?: string;
} {
  const p = path.join(projectDir, ".vercel", "project.json");
  if (!fs.existsSync(p)) return {};
  try { return JSON.parse(fs.readFileSync(p, "utf-8")); } catch { return {}; }
}

// Quick check: is AI_GATEWAY_API_KEY available in env or .env.local?
export function hasGatewayApiKey(projectDir: string = process.cwd()): string | null {
  if (process.env.AI_GATEWAY_API_KEY) return process.env.AI_GATEWAY_API_KEY;
  const candidates = [".env.local", ".env"];
  for (const f of candidates) {
    const p = path.join(projectDir, f);
    if (!fs.existsSync(p)) continue;
    const line = fs.readFileSync(p, "utf-8").split("\n")
      .find(l => l.startsWith("AI_GATEWAY_API_KEY="));
    if (line) return line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
  }
  return null;
}
