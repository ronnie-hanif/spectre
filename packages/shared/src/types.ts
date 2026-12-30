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

export type ToolName = 'read' | 'write' | 'edit' | 'bash' | 'grep' | 'glob' | 'scan' | 'retrieve' | 'haunt'

// ─── Chat / tool-calling (agent runtime) ─────────────────────────────────────

export interface ToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
  /**
   * Provider-opaque data attached to the tool call that must round-trip
   * back to the provider on the next turn (e.g. Gemini 3.x requires its
   * `extra_content.google.thought_signature` echoed in functionCall parts,
   * and rejects multi-turn tool use without it). Never interpreted by
   * Spectre; carried verbatim.
   */
  extraContent?: unknown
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
  /** Set when the run was scoped with --diff: the git ref compared against. */
  diffRef?: string
  caps: { maxCostUsd: number; maxCandidates: number; maxDurationMinutes: number; concurrency: number }
  candidateCount: number
  truncated: boolean
  bySeverity: Record<Severity, number>
  bySource: Record<HauntCandidateSource, number>
  /** Investigation fields (M2+). Absent on dry runs. */
  model?: string
  provider?: string
  status?: 'running' | 'completed' | 'capped'
  finishedAt?: string
  spendUsd?: number
  verdictCounts?: { confirmed: number; dismissed: number; needsHuman: number; error: number }
  revalidationCounts?: { survived: number; refuted: number; uncertain: number }
}

/** Why an investigator dismissed a candidate (HAUNT.md §7.2). */
export type DismissalReason =
  | 'input-validated'
  | 'not-reachable'
  | 'framework-protected'
  | 'test-only'
  | 'false-pattern'
  | 'other'

/**
 * Structured investigator verdict (HAUNT.md §7.2). The harness validates
 * every verdict against this shape; malformed verdicts are retried once,
 * then the candidate is marked `error`.
 */
export interface Verdict {
  candidateId: string
  outcome: 'confirmed' | 'dismissed' | 'needs-human'
  /** Required when outcome=confirmed. */
  severity?: Severity
  category?: string
  dataFlow?: { source: string; sink: string; path: string[] }
  /** Required when outcome=dismissed. */
  dismissalReason?: DismissalReason
  dismissalNote?: string
  explanation: string
  suggestedFix?: string
  /** Model + spend that produced this verdict (orchestrator-stamped). */
  model?: string
  costUsd?: number
}

/**
 * Fresh-context revalidation of a confirmed verdict (HAUNT.md §7.3).
 * The revalidator sees only the finding + evidence, never the
 * investigator's reasoning, and tries to refute it.
 */
export interface Revalidation {
  candidateId: string
  outcome: 'survived' | 'refuted' | 'uncertain'
  /** Required when outcome=refuted: the protection found, with file:line. */
  refutation?: string
  note: string
  model?: string
  costUsd?: number
}

export interface HauntFinding {
  candidate: HauntCandidate
  verdict: Verdict
  revalidation?: Revalidation
}

export type TrafficLight = 'safe' | 'fix-first' | 'serious'

/**
 * The run report (HAUNT.md §7.4). Every number in report.md is countable
 * from this structure. Traffic light rules (§5 + §14 decision 2):
 * any survived critical → serious; any other confirmed, any unverified
 * confirmed, any open needs-human, any error, or a capped run →
 * fix-first; otherwise safe.
 */
export interface HauntReport {
  hauntId: string
  generatedAt: string
  trafficLight: TrafficLight
  /** Confirmed and survived revalidation. */
  confirmed: HauntFinding[]
  /** Confirmed but revalidation was uncertain or never ran. */
  unverified: HauntFinding[]
  needsHuman: HauntFinding[]
  /** Confirmed by the investigator, refuted on revalidation (appendix). */
  refuted: HauntFinding[]
  dismissed: HauntFinding[]
  errors: Array<{ candidateId: string; error: string }>
  spendUsd: number
  capped: boolean
}
