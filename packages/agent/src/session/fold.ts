import { EventSchema } from '@infinia/v2-protocol'

import type { Event, Question } from '@infinia/v2-protocol'

import { ApprovalPolicies, ReasoningEfforts, SandboxLevels, SessionModes } from '@infinia/v2-protocol'

import { SessionError } from './errors.js'
import { initialState } from './state.js'
import type {
  ActivityItem,
  MessagePartState,
  RunView,
  SessionState,
  TimelineEntry,
} from './state.js'

export { initialState }

/**
 * Fold a full log into the session state (S-04 R8). Pure: every frame is
 * validated against `EventSchema` (R7 — a valid-JSON frame that fails the
 * schema is `SESSION_LOG_CORRUPT` with its 1-based line number), the first
 * frame must be `session.created` (R8), and each frame is then applied in
 * order. Throws `SessionError` on corruption.
 */
export function fold(frames: readonly Event[]): SessionState {
  const state = initialState()
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    if (frame === undefined) continue
    const checked = EventSchema.safeParse(frame)
    if (!checked.success) {
      throw new SessionError('SESSION_LOG_CORRUPT', `invalid frame at line ${i + 1}`)
    }
    if (i === 0 && checked.data.type !== 'session.created') {
      throw new SessionError('SESSION_LOG_CORRUPT', 'first frame is not session.created')
    }
    foldEvent(state, checked.data)
  }
  return state
}

/**
 * Apply one already-validated frame to `state` in place and return it. Used
 * by `fold` and by the service when appending frames it just wrote (R10
 * closures, rewind/clear markers) without re-reading the log.
 */
export function foldEvent(state: SessionState, event: Event): SessionState {
  state.updatedAt = event.ts
  state.lastSeq = event.seq
  switch (event.type) {
    case 'session.created':
      state.id = event.payload.sessionId
      state.createdAt = event.ts
      break
    case 'session.updated':
      applyPatch(state, event.payload.patch)
      break
    // specs/projects R3 (card P1): the session's project membership. Written
    // once at creation and immutable afterwards (no patch path touches it);
    // legacy logs without the frame fold as the initial `null` (R8).
    case 'session.project.set':
      state.projectId = event.payload.projectId
      break
    case 'session.deleted':
      state.deleted = true
      break
    case 'turn.started':
      applyTurnStarted(state, event)
      break
    // R37〔2026-12-03 补〕: every turn terminal frame closes a pending question
    // (a timeout/cancel closure rides the tool.call.failed / turn.cancelled
    // frames — the protocol has no question-closure event).
    case 'turn.completed': {
      state.status = 'idle'
      state.turnId = null
      state.pendingQuestion = null
      // R19: the optional vendor breakdowns sum over the defined values only —
      // they stay absent until some turn.completed / usage.updated reports them.
      const cachedInputTokens = addOptional(state.usage.cachedInputTokens, event.payload.usage.cachedInputTokens)
      const reasoningTokens = addOptional(state.usage.reasoningTokens, event.payload.usage.reasoningTokens)
      state.usage = {
        inputTokens: state.usage.inputTokens + event.payload.usage.inputTokens,
        outputTokens: state.usage.outputTokens + event.payload.usage.outputTokens,
        ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
        ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
      }
      recordTurnDuration(state, event.payload.turnId, event.payload.durationMs, event.ts)
      endTurn(state, event.payload.turnId)
      break
    }
    case 'turn.failed':
      state.status = 'idle'
      state.turnId = null
      state.pendingQuestion = null
      state.lastError = event.payload.error
      endTurn(state, event.payload.turnId)
      break
    case 'turn.cancelled':
      state.status = 'idle'
      state.turnId = null
      state.pendingQuestion = null
      endTurn(state, event.payload.turnId)
      break
    case 'turn.queued': {
      const entry = {
        turnId: event.payload.turnId,
        position: event.payload.position,
        text: event.payload.text,
      }
      state.queue = [...state.queue.filter((item) => item.turnId !== entry.turnId), entry].sort(
        (a, b) => a.position - b.position,
      )
      break
    }
    case 'message.started': {
      const part: MessagePartState = {
        messageId: event.payload.messageId,
        part: event.payload.part,
        text: '',
        done: false,
        startedAt: event.ts,
        endedAt: null,
        durationMs: null,
      }
      state.parts.push(part)
      pushTimeline(state, { kind: 'message', messageId: part.messageId, ts: event.ts })
      break
    }
    case 'message.delta': {
      const part = lastPart(state, event.payload.messageId, event.payload.part)
      if (part !== undefined) part.text += event.payload.text
      break
    }
    case 'message.completed': {
      const part = lastPart(state, event.payload.messageId, event.payload.part)
      if (part !== undefined) {
        part.done = true
        part.endedAt = event.ts
        part.durationMs =
          event.payload.durationMs ?? Date.parse(event.ts) - Date.parse(part.startedAt)
      }
      break
    }
    case 'tool.call.created': {
      const item: ActivityItem = {
        callId: event.payload.callId,
        tool: event.payload.tool,
        effect: event.payload.effect,
        target: event.payload.target,
        input: event.payload.input,
        status: 'created',
        startedAt: event.ts,
        endedAt: null,
        durationMs: null,
        summary: null,
        output: null,
        error: null,
      }
      state.activity.push(item)
      pushTimeline(state, { kind: 'activity', callId: item.callId, ts: event.ts })
      break
    }
    case 'tool.call.running': {
      const item = lastActivity(state, event.payload.callId)
      if (item !== undefined) item.status = 'running'
      break
    }
    case 'tool.call.completed': {
      const item = lastActivity(state, event.payload.callId)
      if (item !== undefined) {
        item.status = 'completed'
        item.endedAt = event.ts
        item.durationMs = event.payload.durationMs
        item.summary = event.payload.summary
        item.output = event.payload.output
      }
      break
    }
    case 'tool.call.failed': {
      const item = lastActivity(state, event.payload.callId)
      if (item !== undefined) {
        item.status = 'failed'
        item.endedAt = event.ts
        item.durationMs = event.payload.durationMs
        item.error = event.payload.error
      }
      break
    }
    case 'approval.requested':
      state.approvals.push({
        approvalId: event.payload.approvalId,
        callId: event.payload.callId,
        title: event.payload.title,
        command: event.payload.command ?? null,
        kind: event.payload.kind ?? 'tool',
        form: event.payload.form ?? null,
        reason: event.payload.reason,
        options: [...event.payload.options],
        turnId: event.turnId,
        requestedAt: event.ts,
        decision: null,
        by: null,
        resolvedAt: null,
      })
      state.status = 'awaiting-approval'
      break
    case 'approval.resolved': {
      const approval = lastApproval(state, event.payload.approvalId)
      if (approval !== undefined) {
        approval.decision = event.payload.decision
        approval.by = event.payload.by
        approval.resolvedAt = event.ts
      }
      if (state.approvals.every((record) => record.decision !== null)) {
        state.status = 'running'
      }
      break
    }
    case 'question.asked':
      state.questions.push(event.payload)
      state.pendingQuestion = event.payload
      break
    case 'question.answered': {
      const question = lastQuestion(state, event.payload.questionId)
      if (question !== undefined) {
        // C34 (S-15 R42 补注 / E44): a skipped close frame carries no answer —
        // the folded question gains `skipped:true` (+ answeredAt) instead.
        const skipped = event.payload.skipped === true
        const answered: Question = {
          ...question,
          ...(event.payload.answer !== undefined ? { answer: event.payload.answer } : {}),
          ...(skipped ? { skipped: true } : {}),
          answeredAt: event.ts,
        }
        state.questions[state.questions.indexOf(question)] = answered
        if (state.pendingQuestion?.id === event.payload.questionId) {
          state.pendingQuestion = null
        }
      }
      break
    }
    case 'context.compacted':
      state.lastCompaction = {
        summary: event.payload.summary,
        droppedMessages: event.payload.droppedMessages,
      }
      break
    case 'usage.updated': {
      // The payload is the session-cumulative usage (R20 replace); the R19
      // optional breakdowns ride along verbatim and are absent when unreported.
      const { cachedInputTokens, reasoningTokens } = event.payload
      state.usage = {
        inputTokens: event.payload.inputTokens,
        outputTokens: event.payload.outputTokens,
        ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
        ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
      }
      state.contextWindow = event.payload.contextWindow
      break
    }
    case 'run.updated':
      upsertRun(state, event.payload.runId, (run) => {
        run.status = event.payload.status
        if (event.payload.currentStep !== undefined) run.currentStep = event.payload.currentStep
      })
      break
    case 'run.step.updated':
      upsertRun(state, event.payload.runId, (run) => {
        const step = run.steps.find((entry) => entry.stepId === event.payload.stepId)
        if (step === undefined) {
          run.steps.push({
            stepId: event.payload.stepId,
            status: event.payload.status,
            output: event.payload.output,
          })
        } else {
          step.status = event.payload.status
          step.output = event.payload.output
        }
      })
      break
    case 'notification.created':
      state.notifications.push({
        notificationId: event.payload.notificationId,
        level: event.payload.level,
        title: event.payload.title,
        body: event.payload.body ?? null,
        ts: event.ts,
      })
      break
    case 'mcp.server.updated': {
      const server = state.mcpServers.find((entry) => entry.serverId === event.payload.serverId)
      if (server === undefined) {
        state.mcpServers.push({ ...event.payload })
      } else {
        server.status = event.payload.status
      }
      break
    }
    case 'file.changed': {
      const change = state.fileChanges.find((entry) => entry.path === event.payload.path)
      if (change === undefined) {
        state.fileChanges.push({ ...event.payload })
      } else {
        change.kind = event.payload.kind
        change.additions += event.payload.additions
        change.deletions += event.payload.deletions
        if (event.payload.kind === 'removed') {
          change.additions = 0
          change.deletions = 0
        }
      }
      break
    }
  }
  return state
}

// --- per-event helpers (S-04 R8) -------------------------------------------

function applyTurnStarted(state: SessionState, event: Extract<Event, { type: 'turn.started' }>): void {
  state.status = 'running'
  const turnId = event.payload.turnId
  state.queue = state.queue.filter((item) => item.turnId !== turnId)
  if (event.payload.input !== undefined) {
    pushTimeline(state, { kind: 'user', turnId, text: event.payload.input.text, ts: event.ts })
  }
  state.turnStartedAt[turnId] = event.ts
  // S-01 R13〔2026-12-13 补 · 代码审查〕: a `turn.started` that arrives while
  // a turn is open is a steer delivery — it has no terminal frame by design,
  // so it neither becomes the session's turn nor an open turn (R10 would
  // otherwise close it on every load/fork and blank `turnId` mid-steer).
  if (state.openTurnIds.length > 0) return
  state.turnId = turnId
  state.openTurnIds.push(turnId)
}

function recordTurnDuration(
  state: SessionState,
  turnId: string,
  durationMs: number | undefined,
  ts: string,
): void {
  if (durationMs !== undefined) {
    state.turnDurations[turnId] = durationMs
    return
  }
  const startedAt = state.turnStartedAt[turnId]
  if (startedAt !== undefined) state.turnDurations[turnId] = Date.parse(ts) - Date.parse(startedAt)
}

/**
 * R19: sum two optional counts, using only the defined values; the result is
 * undefined when neither side reports one (the field stays absent).
 */
function addOptional(a: number | undefined, b: number | undefined): number | undefined {
  return a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0)
}

/** `patch` merges shallowly; the two marker keys trigger their R8/R13 resets. */
function applyPatch(state: SessionState, patch: Record<string, unknown>): void {
  if (typeof patch.rewoundToSeq === 'number') discardDerivedAfterRewind(state)
  if (patch.clearedAt !== undefined) clearDerived(state)
  if (typeof patch.title === 'string') state.title = patch.title
  if (patch.model === null || typeof patch.model === 'string') state.model = patch.model
  // specs/session R27〔2026-12-26 补〕: a non-empty string pins the subagent
  // model, explicit `null` writes the follow value back; anything else is
  // ignored (same fold discipline as `sandbox`, E27).
  if (patch.subagentModel === null || (typeof patch.subagentModel === 'string' && patch.subagentModel !== '')) {
    state.subagentModel = patch.subagentModel
  }
  // specs/economy R1〔2026-12-27 补〕: only a boolean flips the switch.
  if (typeof patch.economy === 'boolean') state.economy = patch.economy
  const sandbox = SandboxLevels.find((level) => level === patch.sandbox)
  if (sandbox !== undefined) state.sandbox = sandbox
  // R23〔2026-12-04 补〕: enum values set the effort, explicit `null` resets it;
  // anything else in the patch is ignored (same fold discipline as `sandbox`).
  if (patch.reasoningEffort === null) state.reasoningEffort = null
  const effort = ReasoningEfforts.find((entry) => entry === patch.reasoningEffort)
  if (effort !== undefined) state.reasoningEffort = effort
  // R25〔2026-12-04 补〕: only the two enum values set the mode (the `sandbox`
  // fold discipline); the initial null renders as the `default` resource value.
  const mode = SessionModes.find((entry) => entry === patch.mode)
  if (mode !== undefined) state.mode = mode
  const policy = ApprovalPolicies.find((entry) => entry === patch.approvalPolicy)
  if (policy !== undefined) state.approvalPolicy = policy
  if (typeof patch.pinned === 'boolean') state.pinned = patch.pinned
  if (typeof patch.archived === 'boolean') state.archived = patch.archived
  // specs/session R26 〔2026-12-15 补〕: the sidebar sort key rides the patch
  // as a finite number; anything else is ignored (same fold discipline as
  // `sandbox`) — a hand-written bad frame leaves the field without a key.
  if (typeof patch.order === 'number' && Number.isFinite(patch.order)) state.order = patch.order
}

/** R8 `rewoundToSeq`: drop the derived state, keep session fields and usage. */
function discardDerivedAfterRewind(state: SessionState): void {
  state.timeline = []
  state.parts = []
  state.activity = []
  state.approvals = []
  state.questions = []
  state.pendingQuestion = null
  state.queue = []
  state.lastCompaction = null
}

/** R13 `clearedAt`: same as above plus lastError, status back to idle. */
function clearDerived(state: SessionState): void {
  discardDerivedAfterRewind(state)
  state.lastError = null
  state.status = 'idle'
  state.turnId = null
  state.openTurnIds = []
}

function endTurn(state: SessionState, turnId: string): void {
  state.openTurnIds = state.openTurnIds.filter((id) => id !== turnId)
}

function pushTimeline(state: SessionState, entry: TimelineEntry): void {
  state.timeline.push(entry)
}

function lastPart(
  state: SessionState,
  messageId: string,
  part: 'text' | 'reasoning',
): MessagePartState | undefined {
  for (let i = state.parts.length - 1; i >= 0; i--) {
    const candidate = state.parts[i]
    if (candidate?.messageId === messageId && candidate.part === part) return candidate
  }
  return undefined
}

function lastActivity(state: SessionState, callId: string): ActivityItem | undefined {
  for (let i = state.activity.length - 1; i >= 0; i--) {
    const candidate = state.activity[i]
    if (candidate?.callId === callId) return candidate
  }
  return undefined
}

function lastApproval(state: SessionState, approvalId: string) {
  for (let i = state.approvals.length - 1; i >= 0; i--) {
    const candidate = state.approvals[i]
    if (candidate?.approvalId === approvalId) return candidate
  }
  return undefined
}

function lastQuestion(state: SessionState, questionId: string) {
  for (let i = state.questions.length - 1; i >= 0; i--) {
    const candidate = state.questions[i]
    if (candidate?.id === questionId) return candidate
  }
  return undefined
}

function upsertRun(state: SessionState, runId: string, update: (run: RunView) => void): void {
  let run = state.runs.find((entry) => entry.runId === runId)
  if (run === undefined) {
    run = { runId, status: 'unknown', currentStep: null, steps: [] }
    state.runs.push(run)
  }
  update(run)
}
