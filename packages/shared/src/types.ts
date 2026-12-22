// ─── Provider types ───────────────────────────────────────────────────────────

export type Severity = 'critical' | 'warning' | 'info'

export type ProviderId = 'anthropic' | 'openai' | 'openai-compatible'

/** @deprecated Use ProviderId — kept for older IPC/session types */
export type ProviderName =
  | ProviderId
  | 'gemini'
  | 'mistral'
  | 'copilot'
  | 'ollama'
  | 'vercel-gateway'

export type AuthMethod = 'byok' | 'oauth' | 'oidc'

export type PermissionEffect = 'allow' | 'ask' | 'deny'

export type PermissionPreset = 'cautious' | 'balanced' | 'autopilot'

export type ToolName = 'read' | 'write' | 'edit' | 'bash' | 'grep' | 'glob' | 'scan' | 'retrieve'

// ─── Chat / tool-calling (agent runtime) ─────────────────────────────────────

export interface ToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  toolCalls?: ToolCall[]
  toolCallId?: string
  name?: string
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface CompletionRequest {
  model: string
  messages: ChatMessage[]
  tools?: ToolDefinition[]
  maxTokens?: number
  system?: string
}

export interface CompletionUsage {
  inputTokens: number
  outputTokens: number
}

export interface CompletionResult {
  message: ChatMessage
  usage: CompletionUsage
  model: string
  provider: ProviderId
}

// ─── Legacy provider request/response ────────────────────────────────────────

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
  containerId?: string
  projectDir: string
  socketPath?: string
  startedAt: string
  model: string
  provider?: ProviderName | string
  permissionPreset?: PermissionPreset
}

// ─── Haunt (agentic security audit, v0.3) ────────────────────────────────────

export type HauntCandidateSource = 'scanner-finding' | 'sink-pattern'

export interface HauntCandidate {
  id: string
  file: string            // path relative to project root
  line: number
  source: HauntCandidateSource
  /** Scanner rule id (source=scanner-finding) or sink category (source=sink-pattern). */
  trigger: string
  severity: Severity      // scanner severity, or 'info' for sink patterns
  title: string
  /** Redacted content window around the location — safe to send to a provider. */
  window: string
  status: 'queued' | 'investigating' | 'revalidating' | 'done' | 'error'
}

export interface HauntRun {
  hauntId: string
  projectDir: string
  startedAt: string
  dryRun: boolean
  caps: { maxCostUsd: number; maxCandidates: number; maxDurationMinutes: number; concurrency: number }
  candidateCount: number
  truncated: boolean
  bySeverity: Record<Severity, number>
  bySource: Record<HauntCandidateSource, number>
}
