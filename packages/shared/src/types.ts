// ─── Provider types ───────────────────────────────────────────────────────────

export type Severity = 'critical' | 'warning' | 'info'

export type ProviderName =
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'mistral'
  | 'copilot'
  | 'ollama'
  | 'vercel-gateway'

export type AuthMethod = 'byok' | 'oauth' | 'oidc'

// ─── Provider request/response (shared across all adapters) ───────────────────

export interface ProviderRequest {
  prompt: string
  systemPrompt?: string
  model?: string
  maxTokens?: number
}

export interface ProviderResponse {
  content: string
  model: string
  inputTokens: number
  outputTokens: number
  provider: ProviderName | string
}

// ─── Scanner types ────────────────────────────────────────────────────────────

export interface Finding {
  id: string
  file: string
  line: number
  column: number
  rule: string
  severity: Severity
  title: string
  description: string
  fix: string
  fixPrompt: string
  cwe?: string
  owasp?: string
}

export interface ScanResult {
  file: string
  scannedAt: string
  durationMs: number
  findings: Finding[]
}

// ─── IPC ──────────────────────────────────────────────────────────────────────

export type AgentMessageType =
  | 'generate'
  | 'fix'
  | 'scan_result'
  | 'generate_result'
  | 'status'
  | 'error'

export interface AgentMessage {
  id: string
  type: AgentMessageType
  payload: unknown
}

// ─── Session ──────────────────────────────────────────────────────────────────

export interface SpectreSession {
  id: string
  containerId: string
  projectDir: string
  socketPath: string
  startedAt: string
  model: string
  provider?: ProviderName | string
}
