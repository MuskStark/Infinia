import type {
  ApprovalPolicy,
  Effect,
  Event,
  Question,
  ReasoningEffort,
  SandboxLevel,
  SessionMode,
  SessionStatus,
} from '@infinia/v2-protocol'

/**
 * Folded session state (S-04 R8): the current state of a session is nothing
 * but the fold of its log — there is no second source of truth. Field shapes
 * follow the S-04 fold table; session resource fields mirror S-15 Session but
 * stay `null` until a log frame carries them (the fold never invents
 * defaults; the server layer applies its own defaults when materializing the
 * HTTP resource).
 */

type RequestedPayload = Extract<Event, { type: 'approval.requested' }>['payload']
type ResolvedPayload = Extract<Event, { type: 'approval.resolved' }>['payload']
type ApprovalOption = RequestedPayload['options'][number]
type Decision = ResolvedPayload['decision']
type ResolvedBy = ResolvedPayload['by']
type ApprovalKind = NonNullable<RequestedPayload['kind']>
type ApprovalFormPayload = NonNullable<RequestedPayload['form']>
type FileChangeKind = Extract<Event, { type: 'file.changed' }>['payload']['kind']

/** Token totals; `turn.completed` accumulates into it (S-04 R20). */
export interface SessionUsage {
  inputTokens: number
  outputTokens: number
  /** R19: vendor-reported breakdowns, absent when not reported. */
  cachedInputTokens?: number | undefined
  reasoningTokens?: number | undefined
}

/** One message part under construction or finished (S-04 R8 message.*). */
export interface MessagePartState {
  messageId: string
  part: 'text' | 'reasoning'
  text: string
  done: boolean
  startedAt: string
  endedAt: string | null
  /** `message.completed` payload value, else the frame-`ts` difference. */
  durationMs: number | null
}

export type ActivityStatus = 'created' | 'running' | 'completed' | 'failed'

/** One tool call as folded from the `tool.call.*` frames. */
export interface ActivityItem {
  callId: string
  tool: string
  effect: Effect
  target: string
  input: unknown
  status: ActivityStatus
  startedAt: string
  endedAt: string | null
  durationMs: number | null
  summary: string | null
  output: unknown
  error: { code: string; message: string } | null
}

/** One approval as folded from `approval.requested` / `approval.resolved`. */
export interface ApprovalRecord {
  approvalId: string
  callId: string
  title: string
  command: string | null
  /** S-07 R17〔2026-12-03 补〕: frames without `kind` fold as the tool kind. */
  kind: ApprovalKind
  /** `kind:"form"` only: the elicitation payload carried verbatim. */
  form: ApprovalFormPayload | null
  reason: string
  options: ApprovalOption[]
  turnId: string | null
  requestedAt: string
  decision: Decision | null
  by: ResolvedBy | null
  resolvedAt: string | null
}

/** A turn waiting in the queue, kept sorted by `position` (S-04 R8). */
export interface QueuedTurn {
  turnId: string
  position: number
  text: string
}

/**
 * Ordered conversation entries: the user bubble derived from `turn.started`
 * input, one entry per assistant message, one per tool call (E2 timeline).
 */
export type TimelineEntry =
  | { kind: 'user'; turnId: string; text: string; ts: string }
  | { kind: 'message'; messageId: string; ts: string }
  | { kind: 'activity'; callId: string; ts: string }

/** Per-file line-count totals accumulated from `file.changed` (E15). */
export interface FileChangeRecord {
  path: string
  kind: FileChangeKind
  additions: number
  deletions: number
}

/** Run view folded from `run.updated` / `run.step.updated` (shape: S-10). */
export interface RunStepView {
  stepId: string
  status: string
  output: unknown
}

export interface RunView {
  runId: string
  status: string
  currentStep: string | null
  steps: RunStepView[]
}

/** Notification view entry (S-04 R8; resource lives in S-15). */
export interface NotificationRecord {
  notificationId: string
  level: string
  title: string
  body: string | null
  ts: string
}

/** MCP server view entry (S-04 R8; resource lives in S-15). */
export interface McpServerRecord {
  serverId: string
  status: string
}

/**
 * The full fold result. `sandbox` / `approvalPolicy` stay `null` until a
 * `session.updated` patch carries them; `createdAt` / `updatedAt` are frame
 * `ts` values (R14). `openTurnIds` tracks turns with `turn.started` but no
 * terminal frame — the dangling turns R10 closes.
 */
export interface SessionState {
  id: string
  createdAt: string | null
  updatedAt: string | null
  title: string
  model: string | null
  /**
   * specs/session R27〔2026-12-26 补〕: the model `task` child sessions created
   * from this session use; `null` = follow the global subagent-model role
   * (specs/subagents R16). The key is always present (like `model`); the
   * field is never read by the session's own turns.
   */
  subagentModel: string | null
  /**
   * specs/economy R1〔2026-12-27 补〕: economy mode — adds one system-prompt
   * line and lets `task` children pick the cheapest model automatically.
   * Never inherited by a child session; the key is always present.
   */
  economy: boolean
  sandbox: SandboxLevel | null
  /** R23〔2026-12-04 补〕: session reasoning effort; `null` = provider default. */
  reasoningEffort: ReasoningEffort | null
  /** R25〔2026-12-04 补〕: interaction mode; `null` = never patched (renders as `default`). */
  mode: SessionMode | null
  /** specs/projects R3 (card P1): owning project, folded from `session.project.set`;
   * `null` only on legacy logs created before the frame existed (specs/projects R8). */
  projectId: string | null
  approvalPolicy: ApprovalPolicy | null
  /**
   * specs/http R46 / specs/session R26 〔2026-12-15 补〕(card W-A): the
   * sidebar's explicit in-group sort key, folded from `session.updated`
   * patches; absent = the session was never sorted.
   */
  order?: number
  pinned: boolean
  archived: boolean
  deleted: boolean

  status: SessionStatus
  turnId: string | null
  timeline: TimelineEntry[]
  parts: MessagePartState[]
  activity: ActivityItem[]
  approvals: ApprovalRecord[]
  questions: Question[]
  pendingQuestion: Question | null
  queue: QueuedTurn[]

  usage: SessionUsage
  contextWindow: number | null
  lastCompaction: { summary: string; droppedMessages: number } | null
  lastError: { code: string; message: string } | null
  turnStartedAt: Record<string, string>
  turnDurations: Record<string, number>
  openTurnIds: string[]

  fileChanges: FileChangeRecord[]
  runs: RunView[]
  notifications: NotificationRecord[]
  mcpServers: McpServerRecord[]

  lastSeq: number
}

/** The empty session shell every fold starts from (S-04 R8). */
export function initialState(): SessionState {
  return {
    id: '',
    createdAt: null,
    updatedAt: null,
    title: '',
    model: null,
    subagentModel: null,
    economy: false,
    sandbox: null,
    reasoningEffort: null,
    mode: null,
    projectId: null,
    approvalPolicy: null,
    pinned: false,
    archived: false,
    deleted: false,

    status: 'idle',
    turnId: null,
    timeline: [],
    parts: [],
    activity: [],
    approvals: [],
    questions: [],
    pendingQuestion: null,
    queue: [],

    usage: { inputTokens: 0, outputTokens: 0 },
    contextWindow: null,
    lastCompaction: null,
    lastError: null,
    turnStartedAt: {},
    turnDurations: {},
    openTurnIds: [],

    fileChanges: [],
    runs: [],
    notifications: [],
    mcpServers: [],

    lastSeq: 0,
  }
}

/** Alias kept for call sites that talk about frames rather than events. */
export type SessionFrame = Event

/** Seeds the machine allocators past every id the restored log already uses. */
export function idSeeds(state: SessionState): { firstTurnNumber: number; firstMessageNumber: number } {
  let maxTurn = 0
  let maxMessage = 0
  const turnPattern = /^t_(\d+)$/
  const messagePattern = /^m_(\d+)$/
  const trackTurn = (id: string): void => {
    const match = turnPattern.exec(id)
    if (match !== null) maxTurn = Math.max(maxTurn, Number(match[1]))
  }
  for (const id of Object.keys(state.turnStartedAt)) trackTurn(id)
  for (const entry of state.timeline) {
    if (entry.kind === 'user') trackTurn(entry.turnId)
  }
  for (const item of state.queue) trackTurn(item.turnId)
  for (const part of state.parts) {
    const match = messagePattern.exec(part.messageId)
    if (match !== null) maxMessage = Math.max(maxMessage, Number(match[1]))
  }
  return { firstTurnNumber: maxTurn + 1, firstMessageNumber: maxMessage + 1 }
}
