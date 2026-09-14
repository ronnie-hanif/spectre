// ─── Provider types ───────────────────────────────────────────────────────────

export type Severity = 'critical' | 'warning' | 'info'

export type ProviderId = 'anthropic' | 'openai' | 'openai-compatible'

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

// ─── Scanner types ────────────────────────────────────────────────────────────

export interface Finding {
  file: string
  line: number
  rule: string
  severity: Severity
  title: string
  description: string
  fix: string
  cwe?: string
  owasp?: string
}

export interface ScanResult {
  file: string
  scannedAt: string
  durationMs: number
  findings: Finding[]
}
