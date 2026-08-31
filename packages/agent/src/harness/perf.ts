/** Local session performance telemetry — never sent externally by default. */

export interface HarnessPerfMetrics {
  sessionStartedAt: number;
  timeToFirstEditMs: number | null;
  totalTaskTimeMs: number;
  scannerLatencyMs: number;
  scannerRuns: number;
  fullScans: number;
  incrementalScans: number;
  modelTurns: number;
  toolCalls: number;
  permissionPrompts: number;
  fileReads: number;
  duplicateReads: number;
  toolOutputBytes: number;
  contextBytesAfterCompression: number;
  verificationTimeMs: number;
  productiveEstimateMs: number;
}

export function createPerfMetrics(): HarnessPerfMetrics {
  return {
    sessionStartedAt: Date.now(),
    timeToFirstEditMs: null,
    totalTaskTimeMs: 0,
    scannerLatencyMs: 0,
    scannerRuns: 0,
    fullScans: 0,
    incrementalScans: 0,
    modelTurns: 0,
    toolCalls: 0,
    permissionPrompts: 0,
    fileReads: 0,
    duplicateReads: 0,
    toolOutputBytes: 0,
    contextBytesAfterCompression: 0,
    verificationTimeMs: 0,
    productiveEstimateMs: 0,
  };
}

export function markFirstEdit(m: HarnessPerfMetrics): void {
  if (m.timeToFirstEditMs == null) {
    m.timeToFirstEditMs = Date.now() - m.sessionStartedAt;
  }
}

/** harness_overhead / total_task_time — 0..1-ish; lower is better. */
export function harnessTax(m: HarnessPerfMetrics): number {
  const total = Math.max(1, Date.now() - m.sessionStartedAt);
  const overhead =
    m.scannerLatencyMs +
    m.verificationTimeMs +
    m.permissionPrompts * 50; // proxy: each prompt ~friction unit
  return Math.min(1, overhead / total);
}

export function formatPerfReport(m: HarnessPerfMetrics): Array<[string, string]> {
  const elapsed = Date.now() - m.sessionStartedAt;
  const tax = harnessTax(m);
  return [
    ["elapsed", `${elapsed} ms`],
    ["ttfe", m.timeToFirstEditMs == null ? "—" : `${m.timeToFirstEditMs} ms`],
    ["model turns", String(m.modelTurns)],
    ["tool calls", String(m.toolCalls)],
    ["permission prompts", String(m.permissionPrompts)],
    ["file reads", `${m.fileReads} (${m.duplicateReads} duplicate)`],
    ["scanner runs", `${m.scannerRuns} (inc=${m.incrementalScans}, full=${m.fullScans})`],
    ["scanner latency", `${m.scannerLatencyMs} ms`],
    ["verify time", `${m.verificationTimeMs} ms`],
    ["tool out bytes", String(m.toolOutputBytes)],
    ["ctx after ccr", String(m.contextBytesAfterCompression)],
    ["harness tax", `${(tax * 100).toFixed(1)}%`],
  ];
}
