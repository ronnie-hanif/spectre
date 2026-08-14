/** Bumped when harness policy (allowlists, gates, skills) changes meaningfully. */
export const POLICY_VERSION = "spectre-harness-2026-08-14";

export function newRunId(): string {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 8);
  return `run-${t}-${r}`;
}

export function defaultWorkflowId(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const r = Math.random().toString(36).slice(2, 6);
  return `session-${yyyy}${mm}${dd}-${r}`;
}
