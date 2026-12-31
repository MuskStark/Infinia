// Session view reducer (frontend plan §2.3, card F0.5): folds protocol
// events into a SessionView. Pure function; immutable updates with
// structural sharing — branches a rule does not touch keep their identity.
import type { TurnAttachment } from '@infinia/v2-protocol'
import type {
  ActivityStep,
  AttachmentRef,
  Event,
  MessagePart,
  PartId,
  PendingApproval,
  QuestionView,
  SessionView,
  TimelineEntry,
  UserMessageEntry,
} from './view.js'
import { partIdOf } from './view.js'

/** Replace the first matching item; identity of the other items is kept. */
function updateAt<T>(items: readonly T[], match: (item: T) => boolean, patch: (item: T) => T): T[] {
  const index = items.findIndex(match)
  if (index === -1) return [...items]
  return items.map((item, i) => (i === index ? patch(item) : item))
}

function accumulateUsage(
  view: SessionView,
  usage: { inputTokens: number; outputTokens: number },
): SessionView['usage'] {
  return {
    ...view.usage,
    inputTokens: view.usage.inputTokens + usage.inputTokens,
    outputTokens: view.usage.outputTokens + usage.outputTokens,
  }
}

/** Milliseconds from `start` to `end`; undefined when the start is unknown. */
function msBetween(start: string | undefined, end: string): number | undefined {
  if (start === undefined) return undefined
  return Date.parse(end) - Date.parse(start)
}

/** Payload `durationMs` when given, else derived from the frame timestamps. */
function durationOf(
  payloadMs: number | undefined,
  start: string | undefined,
  end: string,
): number | undefined {
  return payloadMs !== undefined ? payloadMs : msBetween(start, end)
}

/** Stable key of a timeline entry, so repeats never append twice. */
function entryKey(entry: TimelineEntry): string {
  switch (entry.kind) {
    case 'user-message':
      return `user-message:${entry.turnId}`
    case 'message':
      return `message:${entry.messageId}`
    case 'activity':
      return `activity:${entry.callId}`
    case 'approval':
      return `approval:${entry.approvalId}`
    case 'question':
      return `question:${entry.questionId}`
    case 'context-boundary':
      return `context-boundary:${entry.at}`
  }
}

/** Timeline with `entry` appended unless an entry with the same key exists. */
function timelineWith(timeline: TimelineEntry[], entry: TimelineEntry): TimelineEntry[] {
  const key = entryKey(entry)
  if (timeline.some((existing) => entryKey(existing) === key)) return timeline
  return [...timeline, entry]
}

/** Merge a part into its message's entry, creating that entry when needed. */
function timelineWithPart(
  timeline: TimelineEntry[],
  messageId: string,
  partId: PartId,
): TimelineEntry[] {
  const index = timeline.findIndex((entry) => entry.kind === 'message' && entry.messageId === messageId)
  if (index === -1) return [...timeline, { kind: 'message', messageId, partIds: [partId] }]
  const entry = timeline[index]
  if (entry !== undefined && entry.kind === 'message' && entry.partIds.includes(partId)) return timeline
  return timeline.map((item, i) =>
    i === index && item.kind === 'message' ? { ...item, partIds: [...item.partIds, partId] } : item,
  )
}

function questionViewOf(payload: Extract<Event, { type: 'question.asked' }>['payload']): QuestionView {
  return {
    questionId: payload.id,
    text: payload.text,
    choices: payload.choices.map((choice) => ({ ...choice })),
    cardinality: payload.cardinality,
    allowFreeText: payload.allowFreeText,
    ...(payload.answer !== undefined ? { answer: payload.answer } : {}),
    ...(payload.answeredAt !== undefined ? { answeredAt: payload.answeredAt } : {}),
    // R42〔2026-12-04 补〕: batch card fields ride through when present.
    ...(payload.header !== undefined ? { header: payload.header } : {}),
    ...(payload.groupId !== undefined ? { groupId: payload.groupId } : {}),
    ...(payload.index !== undefined ? { index: payload.index } : {}),
    ...(payload.total !== undefined ? { total: payload.total } : {}),
  }
}

/** Normalize one wire attachment element (id or object) to its reference. */
function attachmentRefOf(attachment: TurnAttachment): AttachmentRef {
  if (typeof attachment === 'string') return { id: attachment }
  return {
    id: attachment.id,
    ...(attachment.name !== undefined ? { name: attachment.name } : {}),
    ...(attachment.mediaType !== undefined ? { mediaType: attachment.mediaType } : {}),
  }
}

/**
 * The user-message entry for `turn.started` input: ids stay in `attachments`
 * for existing consumers; the parsed list (names/mediaTypes) and the mentions
 * ride along when the event carried them.
 */
function userMessageEntryOf(
  turnId: string,
  input: NonNullable<Extract<Event, { type: 'turn.started' }>['payload']['input']>,
): UserMessageEntry {
  const refs = input.attachments !== undefined ? input.attachments.map(attachmentRefOf) : []
  return {
    kind: 'user-message',
    turnId,
    text: input.text,
    attachments: refs.map((ref) => ref.id),
    ...(input.attachments !== undefined ? { attachmentDetails: refs } : {}),
    ...(input.mentions !== undefined ? { mentions: [...input.mentions] } : {}),
    // specs/web R171 (2026-12-30 安全审查): only a notification-origin turn
    // (the background-task wake) is marked; user turns stay unmarked.
    ...(input.origin === 'notification' ? { origin: 'notification' as const } : {}),
  }
}

/**
 * Terminal settle (card U16, specs/web R108): a successful `turn.completed`
 * means no part of the turn can still be streaming. Parts whose
 * `message.completed` frame was lost (a skipped/malformed frame, or frames the
 * client never received) are force-settled here so the frame reaches its
 * settled rendering instead of a dangling caret or 思考中 line. Failure/cancel
 * terminals deliberately keep open parts — the renderer reads them as
 * "stopped", which is the honest outcome there.
 */
function settleOpenParts(parts: MessagePart[], endedAt: string): MessagePart[] {
  let changed = false
  const next = parts.map((part) => {
    if (part.done) return part
    changed = true
    const durationMs = durationOf(undefined, part.startedAt, endedAt)
    return { ...part, done: true, endedAt, ...(durationMs === undefined ? {} : { durationMs }) }
  })
  return changed ? next : parts
}

export function reduce(view: SessionView, event: Event): SessionView {
  switch (event.type) {
    case 'turn.started': {
      const turnId = event.payload.turnId
      const queue = view.queue.filter((turn) => turn.turnId !== turnId)
      const input = event.payload.input
      const timeline =
        input === undefined
          ? view.timeline
          : timelineWith(view.timeline, userMessageEntryOf(turnId, input))
      return {
        ...view,
        status: 'running',
        turnId,
        queue: queue.length === view.queue.length ? view.queue : queue,
        turnStartedAt: { ...view.turnStartedAt, [turnId]: event.ts },
        ...(timeline !== view.timeline ? { timeline } : {}),
      }
    }
    case 'turn.completed': {
      const turnId = event.payload.turnId
      const duration = durationOf(event.payload.durationMs, view.turnStartedAt[turnId], event.ts)
      const parts = settleOpenParts(view.parts, event.ts)
      return {
        ...view,
        status: 'idle',
        turnId: null,
        pendingQuestion: null,
        parts,
        usage: accumulateUsage(view, event.payload.usage),
        // specs/web R98: the per-turn usage the settled frame's meta reads.
        turnUsage: { ...view.turnUsage, [turnId]: { ...event.payload.usage } },
        ...(duration === undefined ? {} : { turnDurations: { ...view.turnDurations, [turnId]: duration } }),
      }
    }
    case 'turn.failed': {
      const turnId = event.payload.turnId
      const duration = msBetween(view.turnStartedAt[turnId], event.ts)
      return {
        ...view,
        status: 'idle',
        turnId: null,
        pendingQuestion: null,
        lastError: { code: event.payload.error.code, message: event.payload.error.message },
        // specs/web R98: the failed frame's own error record (the session-level
        // `lastError` cannot say which turn failed).
        turnErrors: {
          ...view.turnErrors,
          [turnId]: { code: event.payload.error.code, message: event.payload.error.message },
        },
        ...(duration === undefined ? {} : { turnDurations: { ...view.turnDurations, [turnId]: duration } }),
      }
    }
    case 'turn.cancelled': {
      const turnId = event.payload.turnId
      const duration = msBetween(view.turnStartedAt[turnId], event.ts)
      return {
        ...view,
        // Session status folds back to idle on cancel; the view-layer
        // `cancelled` status is no longer produced (S-04 R9/R22).
        status: 'idle',
        turnId: null,
        pendingQuestion: null,
        ...(duration === undefined ? {} : { turnDurations: { ...view.turnDurations, [turnId]: duration } }),
      }
    }
    case 'turn.queued': {
      const { turnId, position, text } = event.payload
      const rest = view.queue.filter((turn) => turn.turnId !== turnId)
      const queue = [...rest, { turnId, position, text }]
      queue.sort((a, b) => a.position - b.position)
      return { ...view, queue }
    }
    case 'message.started': {
      const { messageId, part } = event.payload
      const timeline = timelineWithPart(view.timeline, messageId, partIdOf({ messageId, part }))
      const exists = view.parts.some((p) => p.messageId === messageId && p.part === part)
      if (exists && timeline === view.timeline) return view
      const parts = exists
        ? view.parts
        : [...view.parts, { messageId, part, text: '', done: false, startedAt: event.ts }]
      return { ...view, parts, ...(timeline !== view.timeline ? { timeline } : {}) }
    }
    case 'message.delta': {
      const { messageId, part, text } = event.payload
      const timeline = timelineWithPart(view.timeline, messageId, partIdOf({ messageId, part }))
      const exists = view.parts.some((p) => p.messageId === messageId && p.part === part)
      if (!exists) {
        return {
          ...view,
          parts: [...view.parts, { messageId, part, text, done: false, startedAt: event.ts }],
          ...(timeline !== view.timeline ? { timeline } : {}),
        }
      }
      return {
        ...view,
        parts: updateAt(
          view.parts,
          (p) => p.messageId === messageId && p.part === part,
          (p) => ({ ...p, text: p.text + text }),
        ),
        ...(timeline !== view.timeline ? { timeline } : {}),
      }
    }
    case 'message.completed': {
      const { messageId, part } = event.payload
      const exists = view.parts.some((p) => p.messageId === messageId && p.part === part)
      if (!exists) return view
      return {
        ...view,
        parts: updateAt(
          view.parts,
          (p) => p.messageId === messageId && p.part === part,
          (p) => {
            const durationMs = durationOf(event.payload.durationMs, p.startedAt, event.ts)
            return { ...p, done: true, endedAt: event.ts, ...(durationMs === undefined ? {} : { durationMs }) }
          },
        ),
      }
    }
    case 'tool.call.created': {
      const p = event.payload
      if (view.activity.some((step) => step.callId === p.callId)) return view
      const step: ActivityStep = {
        callId: p.callId,
        tool: p.tool,
        effect: p.effect,
        target: p.target,
        status: 'created',
        ...(p.input !== undefined ? { input: p.input } : {}),
      }
      return {
        ...view,
        activity: [...view.activity, step],
        timeline: timelineWith(view.timeline, { kind: 'activity', callId: p.callId }),
      }
    }
    case 'tool.call.running': {
      const p = event.payload
      if (!view.activity.some((step) => step.callId === p.callId)) return view
      return {
        ...view,
        activity: updateAt(
          view.activity,
          (step) => step.callId === p.callId,
          (step) => ({ ...step, tool: p.tool, effect: p.effect, target: p.target, status: 'running', ...(p.input !== undefined ? { input: p.input } : {}) }),
        ),
      }
    }
    case 'tool.call.completed': {
      const p = event.payload
      if (!view.activity.some((step) => step.callId === p.callId)) return view
      return {
        ...view,
        activity: updateAt(
          view.activity,
          (step) => step.callId === p.callId,
          (step) => ({
            ...step,
            tool: p.tool,
            effect: p.effect,
            target: p.target,
            status: 'completed',
            durationMs: p.durationMs,
            summary: p.summary,
            ...(p.output !== undefined ? { output: p.output } : {}),
            // 〔2026-12-10 · S-07 R23〕`_meta` rides verbatim (no trimming).
            ...(p.meta !== undefined ? { meta: p.meta } : {}),
          }),
        ),
      }
    }
    case 'tool.call.failed': {
      const p = event.payload
      if (!view.activity.some((step) => step.callId === p.callId)) return view
      return {
        ...view,
        activity: updateAt(
          view.activity,
          (step) => step.callId === p.callId,
          (step) => ({
            ...step,
            tool: p.tool,
            effect: p.effect,
            target: p.target,
            status: 'failed',
            durationMs: p.durationMs,
            error: { code: p.error.code, message: p.error.message },
          }),
        ),
      }
    }
    case 'approval.requested': {
      const p = event.payload
      const request: PendingApproval = {
        approvalId: p.approvalId,
        callId: p.callId,
        title: p.title,
        reason: p.reason,
        options: [...p.options],
        ...(p.command !== undefined ? { command: p.command } : {}),
      }
      const exists = view.approvals.some((a) => a.approvalId === p.approvalId)
      const approvals = exists
        ? updateAt(view.approvals, (a) => a.approvalId === p.approvalId, () => request)
        : [...view.approvals, request]
      return {
        ...view,
        approvals,
        timeline: timelineWith(view.timeline, { kind: 'approval', approvalId: p.approvalId }),
        status: 'awaiting-approval',
      }
    }
    case 'approval.resolved': {
      const p = event.payload
      const approvals = updateAt(
        view.approvals,
        (a) => a.approvalId === p.approvalId,
        (a) => ({ ...a, resolution: { decision: p.decision, by: p.by } }),
      )
      const unresolved = approvals.some((a) => a.resolution === undefined)
      return { ...view, approvals, status: unresolved ? view.status : 'running' }
    }
    case 'question.asked': {
      const p = event.payload
      const question = questionViewOf(p)
      return {
        ...view,
        questions: { ...view.questions, [p.id]: question },
        pendingQuestion: question,
        timeline: timelineWith(view.timeline, { kind: 'question', questionId: p.id }),
      }
    }
    case 'question.answered': {
      const { questionId, answer, skipped } = event.payload
      const existing: QuestionView | undefined = view.questions[questionId]
      if (existing === undefined) return view
      return {
        ...view,
        // C34: a skipped close frame carries no answer — the view question
        // gains `skipped:true` (+ answeredAt) and settles like an answered one.
        questions: {
          ...view.questions,
          [questionId]: {
            ...existing,
            ...(answer !== undefined ? { answer } : {}),
            ...(skipped === true ? { skipped: true } : {}),
            answeredAt: event.ts,
          },
        },
        pendingQuestion: view.pendingQuestion?.questionId === questionId ? null : view.pendingQuestion,
      }
    }
    case 'context.compacted':
      return {
        ...view,
        lastCompaction: { summary: event.payload.summary, droppedMessages: event.payload.droppedMessages },
        // specs/web R159 (card V-G): the compaction also enters the timeline
        // at its arrival position as the visual boundary marker; the notice
        // above the composer keeps reading `lastCompaction`. Deduped on the
        // frame's ts like every other entry (entryKey).
        timeline: timelineWith(view.timeline, { kind: 'context-boundary', at: event.ts }),
      }
    case 'usage.updated':
      return {
        ...view,
        usage: {
          inputTokens: event.payload.inputTokens,
          outputTokens: event.payload.outputTokens,
          contextWindow: event.payload.contextWindow,
        },
      }

    case 'file.changed': {
      const { path, kind, additions, deletions } = event.payload
      // One entry per path; the payload carries this change's delta, so counts
      // accumulate across events (S-04 R8/E15). `removed` zeroes the path.
      const known = view.fileChanges.find((change) => change.path === path)
      const next =
        kind === 'removed'
          ? { path, status: kind, additions: 0, deletions: 0 }
          : {
              path,
              status: kind,
              additions: (known?.additions ?? 0) + additions,
              deletions: (known?.deletions ?? 0) + deletions,
            }
      const fileChanges = known !== undefined
        ? updateAt(view.fileChanges, (change) => change.path === path, () => next)
        : [...view.fileChanges, next]
      return { ...view, fileChanges }
    }

    case 'session.updated': {
      // specs/web R10 (S-04 R25, card W2): the interaction mode rides the
      // resource patch; every other patch field is not projected here, and a
      // patch without a usable mode keeps the view's identity.
      const mode = event.payload.patch['mode']
      if ((mode !== 'plan' && mode !== 'default') || view.mode === mode) return view
      return { ...view, mode }
    }

    // specs/projects R3 (card P1): the owning project is written once at
    // creation; the fold records it for the project-scoped sidebar (P3).
    case 'session.project.set':
      return { ...view, projectId: event.payload.projectId }

    // Events the session view does not project: session.* (except the mode
    // patch and the project frame above), run.*, system notices, and the two
    // global frames of card R10 (specs/account, specs/store) — the store page
    // and the avatar read those off the global tap, not the session view.
    case 'session.created':
    case 'session.deleted':
    case 'run.updated':
    case 'run.step.updated':
    case 'run.usage':
    case 'notification.created':
    case 'mcp.server.updated':
    case 'account.updated':
    case 'store.changed':
      return view
  }
}
