import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { ProviderId } from "@spectre-agent/shared";

export interface StoredAuth {
  provider: ProviderId;
  apiKey?: string;
  baseUrl?: string;
  /** Extra request headers for gateways that require them (e.g. OpenCode
   *  Go routes by an `x-opencode-session` header and rejects requests
   *  without one). Sourced from SPECTRE_EXTRA_HEADERS in env resolution. */
  extraHeaders?: Record<string, string>;
  label?: string;
  storedAt: string;
}

interface AuthFile {
  version: 1;
  credentials: EncryptedCredential[];
}

interface EncryptedCredential {
  provider: ProviderId;
  label?: string;
  baseUrl?: string;
  encryptedApiKey?: string;
  iv?: string;
  authTag?: string;
  storedAt: string;
}

const CONFIG_DIR = path.join(os.homedir(), ".config", "spectre");
const AUTH_PATH = path.join(CONFIG_DIR, "auth.json");
const KEY_PATH = path.join(CONFIG_DIR, ".machine-key");

function ensureConfigDir(): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
}

function machineKey(): Buffer {
  ensureConfigDir();
  if (fs.existsSync(KEY_PATH)) {
    return fs.readFileSync(KEY_PATH);
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_PATH, key, { mode: 0o600 });
  return key;
}

function encrypt(plaintext: string): { encrypted: string; iv: string; authTag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", machineKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    encrypted: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

function decrypt(encrypted: string, iv: string, authTag: string): string {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    machineKey(),
    Buffer.from(iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(authTag, "base64"));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64")),
    decipher.final(),
  ]);
  return plain.toString("utf8");
}

function readFile(): AuthFile {
  if (!fs.existsSync(AUTH_PATH)) return { version: 1, credentials: [] };
  try {
    return JSON.parse(fs.readFileSync(AUTH_PATH, "utf8")) as AuthFile;
  } catch {
    return { version: 1, credentials: [] };
  }
}

function writeFile(data: AuthFile): void {
  ensureConfigDir();
  fs.writeFileSync(AUTH_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
}

/** Parse SPECTRE_EXTRA_HEADERS (a JSON object of header name → value).
 *  Malformed input yields no headers rather than failing the request. */
function parseExtraHeaders(raw: string | undefined): Record<string, string> | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return undefined;
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && v) out[k] = v;
    }
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Resolve credentials: stored auth first, then environment variables. */
export function resolveAuth(provider: ProviderId): StoredAuth | null {
  const stored = listAuth().find((c) => c.provider === provider);
  if (stored?.apiKey || (provider === "openai-compatible" && stored?.baseUrl)) {
    return stored;
  }

  if (provider === "anthropic") {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (apiKey) return { provider, apiKey, storedAt: "env" };
  }
  if (provider === "openai") {
    const apiKey = process.env.OPENAI_API_KEY;
    if (apiKey) return { provider, apiKey, storedAt: "env" };
  }
  if (provider === "openai-compatible") {
    const apiKey = process.env.SPECTRE_API_KEY ?? process.env.OPENAI_API_KEY;
    const baseUrl =
      process.env.SPECTRE_BASE_URL ??
      process.env.OPENAI_BASE_URL ??
      process.env.AI_GATEWAY_BASE_URL;
    if (baseUrl) {
      return {
        provider,
        apiKey,
        baseUrl,
        extraHeaders: parseExtraHeaders(process.env.SPECTRE_EXTRA_HEADERS),
        label: "env",
        storedAt: "env",
      };
    }
  }
  return null;
}

export function listAuth(): StoredAuth[] {
  const file = readFile();
  return file.credentials.map((c) => {
    let apiKey: string | undefined;
    if (c.encryptedApiKey && c.iv && c.authTag) {
      try {
        apiKey = decrypt(c.encryptedApiKey, c.iv, c.authTag);
      } catch {
        apiKey = undefined;
      }
    }
    return {
      provider: c.provider,
      apiKey,
      baseUrl: c.baseUrl,
      label: c.label,
      storedAt: c.storedAt,
    };
  });
}

export function saveAuth(auth: {
  provider: ProviderId;
  apiKey?: string;
  baseUrl?: string;
  label?: string;
}): StoredAuth {
  const file = readFile();
  const storedAt = new Date().toISOString();
  const entry: EncryptedCredential = {
    provider: auth.provider,
    label: auth.label,
    baseUrl: auth.baseUrl,
    storedAt,
  };
  if (auth.apiKey) {
    const enc = encrypt(auth.apiKey);
    entry.encryptedApiKey = enc.encrypted;
    entry.iv = enc.iv;
    entry.authTag = enc.authTag;
  }
  file.credentials = file.credentials.filter((c) => c.provider !== auth.provider);
  file.credentials.push(entry);
  writeFile(file);
  return {
    provider: auth.provider,
    apiKey: auth.apiKey,
    baseUrl: auth.baseUrl,
    label: auth.label,
    storedAt,
  };
}

export function removeAuth(provider: ProviderId): boolean {
  const file = readFile();
  const before = file.credentials.length;
  file.credentials = file.credentials.filter((c) => c.provider !== provider);
  writeFile(file);
  return file.credentials.length < before;
}

export function authPath(): string {
  return AUTH_PATH;
}

/** First usable provider in preference order. */
export function firstConnectedProvider(): ProviderId | null {
  const order: ProviderId[] = ["anthropic", "openai", "openai-compatible"];
  for (const p of order) {
    if (resolveAuth(p)) return p;
  }
  return null;
}
