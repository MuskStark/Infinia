// Session view model (frontend plan §2.3, card F0.5): the single source of
// truth components read, produced by folding protocol events.
//
import type { QuestionAnswer, QuestionCardinality, QuestionChoice, SessionMode } from '@infinia/v2-protocol'

export type Effect = 'read' | 'write' | 'execute' | 'network'

export interface ActivityStep {
  callId: string
  tool: string
  effect: Effect
  target: string
  input?: unknown
  status: 'created' | 'running' | 'completed' | 'failed'
  durationMs?: number
  summary?: string
  output?: unknown
  /**
   * 〔2026-12-10 · S-07 R23〕the `tool.call.completed` payload's `meta`, stored
   * verbatim when present (card R6.7 §1); the web host hands it to the bound
   * MCP App after the handshake (R27). Absent on every other frame.
   */
  meta?: unknown
  error?: { code: string; message: string }
}

export type ApprovalOption = 'allow-once' | 'allow-always' | 'deny'
/** Mirrors the protocol `ResolvedBySchema` (`hook` = a PermissionRequest hook auto-resolution, card C34). */
export type ResolvedBy = 'user' | 'timeout' | 'cancel' | 'hook'

export interface PendingApproval {
  approvalId: string
  callId: string
  title: string
  command?: string
  reason: string
  options: ApprovalOption[]
  resolution?: { decision: ApprovalOption; by: ResolvedBy }
}

export interface MessagePart {
  messageId: string
  part: 'text' | 'reasoning'
  text: string
  done: boolean
  /** Envelope `ts` of the frame that opened the part (plan §3.3). */
  startedAt?: string
  /** Envelope `ts` of the `message.completed` frame. */
  endedAt?: string
  /** Payload `durationMs` of `message.completed`, else `endedAt − startedAt`. */
  durationMs?: number
}

/** Stable reference to one entry of `parts` (`${messageId}:${part}`). */
export type PartId = string

export function partIdOf(part: Pick<MessagePart, 'messageId' | 'part'>): PartId {
  return `${part.messageId}:${part.part}`
}

export interface QueuedTurn {
  turnId: string
  position: number
  text: string
}

/**
 * View statuses. Folding only ever produces the three session-resource values
 * (S-04 R9/R22: `turn.cancelled` folds back to `idle`); `cancelled` remains a
 * member for view-layer consumers (web sidebar/composer) but is no longer
 * produced by `reduce`.
 */
export type SessionStatus = 'idle' | 'running' | 'awaiting-approval' | 'cancelled'

/**
 * Attachment reference parsed from a `turn.started` input attachments element:
 * every element carries at least its id; name/mediaType ride along when the
 * event carried them (the `{id,name?,mediaType?}` wire union).
 */
export interface AttachmentRef {
  id: string
  name?: string
  mediaType?: string
}

/** Timeline entry for the input a turn started from (`turn.started.input`). */
export interface UserMessageEntry {
  kind: 'user-message'
  turnId: string
  text: string
  /** Attachment ids, normalized to `[]` when the event carried no attachments. */
  attachments: string[]
  /**
   * The parsed attachment list (id plus optional name/mediaType), present when
   * the event carried attachments. Chip labels read this instead of a lookup.
   */
  attachmentDetails?: AttachmentRef[]
  /** Paths/resources mentioned via `input.mentions`; present when carried. */
  mentions?: string[]
}

/** One workspace file change projected from `file.changed` (S-15 gap fix). */
export type FileChangeStatus = 'added' | 'modified' | 'removed'

/**
 * Workspace change folded into the view: one entry per path, latest status
 * winning and the payload line counts accumulating per path (each `file.changed`
 * carries this change's delta, S-04 R8/E15); `status:"removed"` resets both
 * counts to zero.
 */
export interface FileChangeView {
  path: string
  status: FileChangeStatus
  /** Accumulated lines added for this path since its first change. */
  additions: number
  /** Accumulated lines deleted for this path since its first change. */
  deletions: number
}

/** One assistant message; all of its parts collapse into a single entry. */
export interface MessageTimelineEntry {
  kind: 'message'
  messageId: string
  /** Part ids of this message, in first-appearance order (see `partIdOf`). */
  partIds: PartId[]
}

/** Reference to an entry of `activity`. */
export interface ActivityTimelineEntry {
  kind: 'activity'
  callId: string
}

/** Reference to an entry of `approvals`. */
export interface ApprovalTimelineEntry {
  kind: 'approval'
  approvalId: string
}

/** Reference to an entry of `questions`. */
export interface QuestionTimelineEntry {
  kind: 'question'
  questionId: string
}

/** The session transcript, in event arrival order (plan §3.3). */
export type TimelineEntry =
  | UserMessageEntry
  | MessageTimelineEntry
  | ActivityTimelineEntry
  | ApprovalTimelineEntry
  | QuestionTimelineEntry

/** A question asked during the session (S-15 Question resource, folded). */
export interface QuestionView {
  questionId: string
  text: string
  choices: QuestionChoice[]
  cardinality: QuestionCardinality
  allowFreeText: boolean
  /** Set by `question.answered`. */
  answer?: QuestionAnswer
  /** Envelope `ts` of `question.answered`. */
  answeredAt?: string
  /**
   * 〔2026-12-04 补 · card C34〕: set by a skipped `question.answered` frame
   * (`{questionId, skipped:true}`, S-15 R42 补注 / E44) — the member closed
   * without an answer; a skipped question never carries `answer`.
   */
  skipped?: boolean
  /**
   * R42〔2026-12-04 补〕: batch-question card fields (ask-user 〔2026-12-04
   * 补〕), copied verbatim from the resource when present. `groupId` is the
   * tool call id every question of one card shares, `index` is 1-based and
   * `total` the card size, `header` the short UI chip label. Single
   * questions leave them undefined.
   */
  header?: string
  groupId?: string
  index?: number
  total?: number
}

export interface SessionView {
  status: SessionStatus
  turnId: string | null
  /**
   * S-04 R25 interaction mode (specs/web R10, card W2): mirrored from
   * `session.updated` patches; `default` when the fold never carried one.
   */
  mode: SessionMode
  /**
   * specs/projects R3 (card P1): the owning project folded from
   * `session.project.set`; `null` on legacy logs without the frame (R8).
   */
  projectId: string | null
  parts: MessagePart[]
  activity: ActivityStep[]
  approvals: PendingApproval[]
  queue: QueuedTurn[]
  /** User input, messages, activity, approvals and questions, in order. */
  timeline: TimelineEntry[]
  /** Workspace changes seen via `file.changed`, one entry per path. */
  fileChanges: FileChangeView[]
  /** Asked questions, keyed by question id. */
  questions: { [questionId: string]: QuestionView }
  /** Latest question still without an answer, or null. */
  pendingQuestion: QuestionView | null
  /** `durationMs` per finished turn (turn.completed/failed/cancelled). */
  turnDurations: { [turnId: string]: number }
  /**
   * 〔2026-12-05 补 · card U9 / specs/web R98〕: `turn.completed` usage per
   * turn, so a settled frame can show its own token count (the cumulative
   * `usage` below is session-wide and cannot).
   */
  turnUsage: { [turnId: string]: { inputTokens: number; outputTokens: number } }
  /**
   * 〔2026-12-05 补 · card U9 / specs/web R98〕: `turn.failed` error per turn,
   * so the failed frame (not just "the latest state") renders the error card.
   */
  turnErrors: { [turnId: string]: { code: string; message: string } }
  /** Envelope `ts` per started turn, so terminal frames can derive durations. */
  turnStartedAt: { [turnId: string]: string }
  usage: { inputTokens: number; outputTokens: number; contextWindow: number | null }
  lastCompaction: { summary: string; droppedMessages: number } | null
  lastError: { code: string; message: string } | null
}

export const initialView: SessionView = {
  status: 'idle',
  turnId: null,
  mode: 'default',
  projectId: null,
  parts: [],
  activity: [],
  approvals: [],
  queue: [],
  timeline: [],
  fileChanges: [],
  questions: {},
  pendingQuestion: null,
  turnDurations: {},
  turnUsage: {},
  turnErrors: {},
  turnStartedAt: {},
  usage: { inputTokens: 0, outputTokens: 0, contextWindow: null },
  lastCompaction: null,
  lastError: null,
}

// The wire event is the protocol's discriminated union; nothing is mirrored here.
export type { Event } from '@infinia/v2-protocol'
