import type {
  ChatCompatRule,
  ChatMessage,
  ChatPort,
  ChatTool,
  Clock,
  Logger,
  ReasoningEffort,
  SessionMode,
  TurnInput,
} from '@infinia/v2-protocol'

import type { RecoveryContextState } from '../context/recovery.js'
import type { ContextPolicy } from '../context/policy.js'
import type { UsageSnapshot } from '../context/usage.js'
import type { HooksRuntime } from '../hooks/index.js'
import type { TurnFrame } from './frames.js'
import type { AttachmentLoader } from './input-expansion.js'
import type { TodoCadence } from './todo-cadence.js'
import type { ToolCallRunner } from './tool-runner.js'

/**
 * Defaults of S-01 R9/R10; overridable per machine for tests and policy.
 * 〔2026-12-04 改〕raised from 40 / 900000 (15 min) to 200 / 3_600_000 (60
 * min) — long-horizon tasks converge through compaction (S-05) and the
 * repeated-call reminder (R31); the caps stay as a last-resort gate.
 */
export const DEFAULT_MAX_TOOL_ROUNDS = 200
export const DEFAULT_WALL_CLOCK_LIMIT_MS = 3_600_000

/**
 * Per-runtime system prompt provider (宿主接线卡). R33〔2026-12-04 改〕: the
 * machine renders it ONCE per runtime (prompt snapshot) and re-sends the
 * frozen bytes on every later request; it is consulted again only after a
 * successful compaction, on a resolved model-id change, or when the runtime
 * is rebuilt. `null` or `''` → the request carries no system message (that
 * shape is frozen the same way). The composition root layers base prompt +
 * `skillsPromptSection()` + `promptMemories(...)` over it; `SessionService`
 * adapts its per-session variant onto this seam.
 */
export type SystemPromptProvider = () => string | null | Promise<string | null>

/** Model facts the machine needs per turn (S-01 R3, R6; S-05 R4). */
export interface ResolvedModel {
  modelId: string
  contextWindow: number
  /** Output reserve for the input budget (S-05 R4); default §3.8 4_096. */
  maxOutput?: number | undefined
  /**
   * R25〔2026-12-13 补〕: the context policy in force for this turn —
   * resolved at turn start (specs/context R25: a settings change applies
   * from the next turn), read by the checkpoint (R5b/R6b) and the reactive
   * compaction gate. Absent → the default policy.
   */
  policy?: ContextPolicy | undefined
}

/**
 * R40〔2026-12-04 补〕: the provider-side request defaults of the session's
 * resolved chat — the model override's compat rules (S-06 R21/R22) and its
 * default effort. `compat` empty / effort unset → the request carries no
 * such field; the session's own effort (S-04 R23) always wins.
 */
export interface TurnChatFacts {
  compat: readonly ChatCompatRule[]
  reasoningEffort?: ReasoningEffort | undefined
}

/** R40 resolver the session wiring injects; `null` = unresolvable → nothing stamped. */
export type ChatFactsResolver = () => TurnChatFacts | null | Promise<TurnChatFacts | null>

/** Acceptance receipt of `steer` / `queue` (S-01 R12/R14). */
export interface QueuedAcceptance {
  turnId: string
  position: number
}

/** Terminal status of a turn (S-01: `completed` / `failed` / `cancelled`). */
export type TurnTerminalStatus = 'completed' | 'failed' | 'cancelled'

/** What a finished turn reports to its starter and to `onTurnTerminal`. */
export interface TurnOutcome {
  turnId: string
  status: TurnTerminalStatus
  /** `turn.completed` only: usage accumulated over the turn (R8). */
  usage?: UsageSnapshot | undefined
  /** `turn.completed` only: turn wall-clock duration in ms (R8). */
  durationMs?: number | undefined
  /** `turn.failed` only: the structured failure (R9/R10/R11). */
  error?: { code: string; message: string } | undefined
}

export interface TurnMachineOptions {
  /** Owning session id; every frame envelope carries it. */
  sessionId: string
  chat: ChatPort
  clock: Clock
  runner: ToolCallRunner
  /**
   * Frame sink. Called synchronously in spec order, before `start` resolves;
   * the receiver publishes (R1.6: append to the log, then fan out with seq).
   */
  onFrame(frame: TurnFrame): void
  /** Resolves the session model per turn; `null` fails `start` (R3). */
  resolveModel(): ResolvedModel | null
  /**
   * R36〔2026-12-04 补〕: resolved ONCE per turn start; the value rides every
   * model request of that turn as `reasoning:{effort}` (S-06 R20), while
   * `null`/undefined keeps the request free of the field. The session wiring
   * injects a resolver over the session's folded `reasoningEffort`, so a PATCH
   * between turns applies from the next turn on (S-04 R23).
   */
  reasoningEffort?: (() => ReasoningEffort | null | undefined) | undefined
  /**
   * R40〔2026-12-04 补〕: per-request chat facts resolver (compat + model
   * default effort); the session wiring binds the session's R11 chat leg.
   * Absent (or resolving null) → requests carry no `compat`/`reasoning`
   * beyond the session effort. Resolved once per request assembly.
   */
  chatFacts?: ChatFactsResolver | undefined
  /**
   * R41〔2026-12-04 补〕: live read of the session's interaction mode
   * (S-04 R25), re-consulted per request as the R33 prompt snapshot's
   * variant — a plan-mode flip re-renders the system prompt exactly once.
   * Absent → the variant is constant (`default`).
   */
  sessionMode?: (() => SessionMode | null | undefined) | undefined
  /** specs/economy R3: joins the mode in the prompt-snapshot key. */
  sessionEconomy?: (() => boolean | undefined) | undefined
  logger?: Logger | undefined
  /** Tool-call round ceiling (R9). */
  maxToolRounds?: number | undefined
  /** Turn wall-clock ceiling in ms (R10). */
  wallClockLimitMs?: number | undefined
  /**
   * Tool directory for request assembly (R4c; R1.7 wires). R32〔2026-12-04 补〕:
   * re-resolved before EVERY model request — a static snapshot or a resolver
   * called per request; the session wiring always passes the function form so
   * tools registered later (MCP projections) become visible to live sessions.
   */
  tools?: readonly ChatTool[] | (() => readonly ChatTool[]) | undefined
  /**
   * System prompt provider consulted once per runtime and frozen afterwards
   * (宿主接线卡, S-08 R6/S-09 R7 injection point; R33 snapshot semantics —
   * see {@link SystemPromptProvider}). Absent → requests carry no system
   * message (the pre-wiring behaviour).
   */
  systemPrompt?: SystemPromptProvider | undefined
  /**
   * R34〔2026-12-04 补〕: consulted before each successful compaction with the
   * derived recovery state; non-empty return text is appended to the summary
   * message as the S-05 R21 `<recovery-context>` block. null/'' → the summary
   * message stays byte-identical to the pre-R34 shape; a throw is warned and
   * the compaction proceeds without the block.
   */
  recoveryContext?: ((state: RecoveryContextState) => Promise<string | null>) | undefined
  /**
   * R27〔2026-12-13 补〕: resolves the compression model's chat port
   * (settings `context.compressModel`) before each compaction's summary
   * request; `null` or an absent option = the session's own port ("follow
   * current model" / unresolvable model). The resolver runs per compaction,
   * so a settings change applies from the next one.
   */
  compactionChat?: (() => Promise<ChatPort | null>) | undefined
  /**
   * R35〔2026-12-04 补〕: stream-recovery attempts per TURN (default 2, see
   * `recovery.ts`). A retryable mid-stream failure re-requests the model from
   * the retained anchor (R28/R35); exhausted budget fails as R11. The budget
   * is shared across the turn's steps, not reset per step.
   */
  streamRecoveryAttempts?: number | undefined
  /**
   * R39〔2026-12-04 补〕: the host-side timestamp of the session's last todo
   * write (the `todo` tool stores under `todo:<sessionId>`; the machine has
   * no store access, so the host reports the fact). Drives the stale-todo
   * reminder cadence (R39): after ten completed model steps past this
   * timestamp, the next tool result carries one `<system-reminder>`. Absent →
   * the reminder never fires.
   */
  todoLastChangedAt?: (() => Promise<string | number | null>) | undefined
  /**
   * Attachment/mention resolver for R24/R25 expansion; implemented by the
   * composition root over the upload store and workspace `FsPort`. Absent →
   * the user message carries the plain input text only.
   */
  attachmentLoader?: AttachmentLoader | undefined
  /** Per-file cap handed to the loader (R24/R25; default 16_384 bytes). */
  mentionMaxBytes?: number | undefined
  /**
   * C28 (specs/hooks/SPEC.md 第二阶段 R12/R13/R16): the hook runtime for the
   * turn-level `UserPromptSubmit` and `Stop` events; absent → those steps
   * skip without awaiting (R16). The tool-level steps use the runner's own
   * copy of the same runtime.
   */
  hooks?: HooksRuntime | undefined
  /** C28: workspace root used as the turn-level hooks' spawn cwd (R9). */
  workspaceRoot?: string | undefined
  /** Conversation seed folded from the session log (R4a; R1.6 wires). */
  initialHistory?: readonly ChatMessage[] | undefined
  /** Seed of the session-cumulative usage (R6; R1.6 wires). */
  initialUsage?: UsageSnapshot | undefined
  /**
   * First value the `t_` id allocator hands out (default 1). R1.6 recovery
   * and fork seed it past the ids already present in the restored log, so a
   * restarted or forked session never re-issues a logged turn id.
   */
  firstTurnNumber?: number | undefined
  /** Same id seeding for the `m_` message allocator (default 1). */
  firstMessageNumber?: number | undefined
  /** Observer for every turn terminal, including dequeued queue items (R15). */
  onTurnTerminal?: ((outcome: TurnOutcome) => void) | undefined
}

/** A steer/queue input accepted while busy, waiting to take effect. */
export interface PendingItem {
  turnId: string
  input: TurnInput
  mode: 'steer' | 'queue'
  position: number
}

/** The one active turn (S-01 R1). */
export interface ActiveTurn {
  turnId: string
  startedAtMs: number
  controller: AbortController
  toolRounds: number
  turnUsage: UsageSnapshot
  /** R35: stream-recovery attempts this turn has consumed so far. */
  streamRecoveries: number
  /** R39: stale-todo reminder cadence state, fresh per turn. */
  todoCadence: TodoCadence
  /** C28 R13: set once the turn's single honored Stop-hook continuation ran. */
  stopContinued: boolean
  /**
   * 〔2026-12-30 补 · 安全审查, specs/turn R42 补 / specs/permission R26〕true
   * when the turn began with no user input (input `origin:"notification"`,
   * the background-task completion wake — including a queued one). Drives the
   * unattended permission tightening: non-read effects ask. Per-turn by
   * construction — it never leaks into the next turn.
   */
  unattended: boolean
}

/** A `message.*` part under construction during a round. */
export interface OpenPart {
  messageId: string
  part: 'text' | 'reasoning'
  startedAtMs: number
}

/** Stream accumulator for one model tool call. */
export interface AssembledCallAcc {
  callId: string
  name: string
  argumentsText: string
  ended: boolean
}

/** What one round reports back to the driving loop. */
export interface RoundResult {
  hasToolCalls: boolean
  limitTripped: boolean
  upstreamFailure: { code: string; message: string } | null
  /**
   * R30〔2026-12-04 补〕: the upstream failure was the provider-reported
   * context overflow (`UPSTREAM_CONTEXT_OVERFLOW`, S-06 码表) — the driving
   * loop may run its once-per-model-step reactive compaction and retry.
   * Meaningful only when `upstreamFailure` is set.
   */
  overflow: boolean
  /**
   * R35〔2026-12-04 补〕: the upstream failure is structurally retryable
   * (`retryable:true` on the thrown error) — the driving loop may spend one
   * unit of the per-turn recovery budget and re-request from the retained
   * anchor. Meaningful only when `upstreamFailure` is set; overflow stays on
   * its R30 path and is never retryable here.
   */
  retryable: boolean
}

/** How a turn left the round loop; maps 1:1 onto the terminal frames. */
export type Termination =
  | { kind: 'completed' }
  | { kind: 'failed'; error: { code: string; message: string } }
  | { kind: 'cancelled' }
