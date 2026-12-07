/**
 * Single source of truth for agent-facing security defaults.
 * Consumers (system prompt, OpenCode plugin, spectre init CLAUDE.md) must
 * import this — do not duplicate the numbered list in prose docs.
 */
export const SECURITY_DEFAULTS: readonly string[] = [
  "Never hardcode API keys, tokens, passwords, or secrets — use environment variables",
  "Always use parameterized queries — never interpolate user input into SQL",
  "Hash passwords with bcrypt or argon2 — never MD5, SHA1, or plain storage",
  "Always add expiresIn (or equivalent) to JWT sign calls",
  "Scope DB queries to the current user where tenancy applies (e.g. WHERE user_id = …)",
  "Add rate limiting to auth endpoints (/login, /register, /reset)",
  "Never use eval() or new Function() with user-controlled input",
  "Keep .env / .env.* out of git before creating env files",
] as const;

/** Compact block for system prompts. */
export function formatSecurityDefaultsBlock(title = "SECURITY DEFAULTS"): string {
  const lines = SECURITY_DEFAULTS.map((r, i) => `${i + 1}. ${r}`);
  return `${title}\n${lines.join("\n")}`;
}
