import * as http from "http";
import * as crypto from "crypto";
import { URL } from "url";
import {
  CredentialManager,
  OAuthConfig,
  OAUTH_CONFIGS,
  ProviderName,
} from "./credentials";

// ─── PKCE OAuth flow ──────────────────────────────────────────────────────────
// Implements RFC 7636 PKCE. The flow:
// 1. Generate code_verifier + code_challenge
// 2. Open browser to provider auth URL
// 3. Start local callback server on :9004
// 4. User authorizes → provider redirects to localhost with ?code=...
// 5. Exchange code for tokens
// 6. Store tokens in OS keychain via CredentialManager
// 7. Shut down local server

const CALLBACK_PORT = 9004;

export async function startOAuthFlow(
  provider: ProviderName,
  creds: CredentialManager
): Promise<void> {
  const config = OAUTH_CONFIGS[provider];
  if (!config) {
    throw new Error(
      `OAuth is not supported for provider "${provider}". Use BYOK instead.`
    );
  }

  if (!config.clientId) {
    throw new Error(
      `OAuth client ID not configured for ${provider}. ` +
        `Set SPECTRE_${provider.toUpperCase()}_CLIENT_ID in your environment.`
    );
  }

  // ── PKCE setup ────────────────────────────────────────────────────────────

  const codeVerifier = base64url(crypto.randomBytes(32));
  const codeChallenge = base64url(
    crypto.createHash("sha256").update(codeVerifier).digest()
  );
  const state = crypto.randomBytes(16).toString("hex");

  // ── Build auth URL ────────────────────────────────────────────────────────

  const authUrl = new URL(config.authEndpoint);
  authUrl.searchParams.set("client_id", config.clientId);
  authUrl.searchParams.set("redirect_uri", config.redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", config.scopes.join(" "));
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  // ── Open browser ──────────────────────────────────────────────────────────

  openBrowser(authUrl.toString());
  console.log(`[spectre-oauth] Opening browser for ${provider} authorization...`);
  console.log(`[spectre-oauth] If the browser didn't open: ${authUrl}`);

  // ── Start callback server ─────────────────────────────────────────────────

  const authCode = await waitForCallback(state);

  // ── Exchange code for tokens ──────────────────────────────────────────────

  const tokens = await exchangeCode(config, authCode, codeVerifier);

  // ── Store in keychain ─────────────────────────────────────────────────────

  await creds.store({
    provider,
    method: "oauth",
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: tokens.expires_in
      ? Date.now() + tokens.expires_in * 1000
      : undefined,
    scopes: config.scopes,
  });

  console.log(`[spectre-oauth] ${provider} connected successfully`);
}

// ─── Callback server ──────────────────────────────────────────────────────────

function waitForCallback(expectedState: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://localhost:${CALLBACK_PORT}`);

      if (url.pathname !== "/oauth/callback") {
        res.writeHead(404);
        res.end();
        return;
      }

      const error = url.searchParams.get("error");
      if (error) {
        const desc = url.searchParams.get("error_description") ?? error;
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(callbackPage("Authorization failed", desc, false));
        server.close();
        reject(new Error(`OAuth error: ${desc}`));
        return;
      }

      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");

      if (state !== expectedState) {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(callbackPage("State mismatch", "Possible CSRF attempt.", false));
        server.close();
        reject(new Error("OAuth state mismatch — possible CSRF"));
        return;
      }

      if (!code) {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(callbackPage("No code received", "The provider did not return an auth code.", false));
        server.close();
        reject(new Error("No auth code in callback"));
        return;
      }

      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(callbackPage("Connected!", "You can close this tab and return to Spectre.", true));
      server.close();
      resolve(code);
    });

    server.listen(CALLBACK_PORT, "127.0.0.1", () => {
      console.log(`[spectre-oauth] Listening for callback on :${CALLBACK_PORT}`);
    });

    // Timeout after 5 minutes
    setTimeout(() => {
      server.close();
      reject(new Error("OAuth timed out — no callback received in 5 minutes"));
    }, 5 * 60 * 1000);
  });
}

// ─── Token exchange ───────────────────────────────────────────────────────────

async function exchangeCode(
  config: OAuthConfig,
  code: string,
  codeVerifier: string
): Promise<any> {
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    client_id: config.clientId,
    code_verifier: codeVerifier,
  });

  const res = await fetch(config.tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: params.toString(),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Token exchange failed (${res.status}): ${body}`);
  }

  return res.json();
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function openBrowser(url: string): void {
  const { execSync } = require("child_process");
  const platform = process.platform;
  try {
    if (platform === "darwin") execSync(`open "${url}"`);
    else if (platform === "win32") execSync(`start "" "${url}"`);
    else execSync(`xdg-open "${url}"`);
  } catch {
    // Browser open failed — user will see the URL in the console
  }
}

function callbackPage(title: string, message: string, success: boolean): string {
  const color = success ? "#1D9E75" : "#E24B4A";
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Spectre — ${title}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#F1EFE8}.card{background:#fff;border-radius:12px;padding:40px 48px;text-align:center;max-width:400px}h1{font-size:22px;font-weight:500;color:${color};margin:0 0 12px}p{font-size:14px;color:#5F5E5A;margin:0}</style>
</head>
<body><div class="card"><h1>${title}</h1><p>${message}</p></div></body>
</html>`;
}
