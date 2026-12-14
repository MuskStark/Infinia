import { describe, expect, it } from 'vitest'
import { EventSchema, EventTypes, type EventType } from './events.js'

const ISO = '2026-12-01T08:00:00.000Z'

function frame(
  type: EventType,
  payload: Record<string, unknown>,
  turnId: string | null = null,
) {
  return { seq: 1, ts: ISO, sessionId: 's_1', turnId, type, payload }
}

const tool = { callId: 'c_1', tool: 'read-file', effect: 'read', target: '/w/a.txt' }

/** One positive and one targeted negative sample per §3.3 event type. */
const SAMPLES: ReadonlyArray<{ type: EventType; valid: unknown; invalid: unknown; why: string }> = [
  {
    type: 'session.created',
    valid: frame('session.created', { sessionId: 's_2' }),
    invalid: { ...frame('session.created', { sessionId: 's_2' }), seq: undefined },
    why: 'missing seq',
  },
  {
    type: 'session.updated', valid: frame('session.updated', { sessionId: 's_1', patch: { title: 'x' } }),
    invalid: frame('session.updated', { sessionId: 's_1' }), why: 'missing patch',
  },
  {
    type: 'session.deleted', valid: frame('session.deleted', { sessionId: 's_1' }),
    invalid: { ...frame('session.deleted', { sessionId: 's_1' }), ts: 'nope' }, why: 'ts is not ISO',
  },
  {
    type: 'session.project.set', valid: frame('session.project.set', { projectId: 'p_a' }),
    invalid: frame('session.project.set', { projectId: 42 }), why: 'projectId is not a string',
  },
  {
    type: 'turn.started',
    valid: frame('turn.started', { turnId: 't_1' }, 't_1'),
    invalid: { ...frame('turn.started', { turnId: 't_1' }, 't_1'), seq: 0 },
    why: 'seq is not positive',
  },
  {
    type: 'turn.completed',
    valid: frame('turn.completed', { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 5 } }, 't_1'),
    invalid: frame('turn.completed', { turnId: 't_1' }, 't_1'),
    why: 'missing usage',
  },
  {
    type: 'turn.failed',
    valid: frame('turn.failed', { turnId: 't_1', error: { code: 'UPSTREAM_MODEL', message: 'boom' } }, 't_1'),
    invalid: frame('turn.failed', { turnId: 't_1', error: { message: 'boom' } }, 't_1'),
    why: 'error missing code',
  },
  {
    type: 'turn.cancelled',
    valid: frame('turn.cancelled', { turnId: 't_1' }, 't_1'),
    invalid: frame('turn.cancelled', {}),
    why: 'payload missing turnId',
  },
  {
    type: 'turn.queued',
    valid: frame('turn.queued', { turnId: 't_2', position: 1, text: 'go on' }),
    invalid: frame('turn.queued', { turnId: 't_2', position: 0, text: 'go on' }),
    why: 'position is not positive',
  },
  {
    type: 'message.started',
    valid: frame('message.started', { messageId: 'm_1', part: 'text' }, 't_1'),
    invalid: frame('message.started', { messageId: 'm_1', part: 'system' }, 't_1'),
    why: 'part is not text|reasoning',
  },
  {
    type: 'message.delta',
    valid: frame('message.delta', { messageId: 'm_1', part: 'reasoning', text: 'th' }, 't_1'),
    invalid: frame('message.delta', { messageId: 'm_1', part: 'text' }, 't_1'),
    why: 'missing text',
  },
  {
    type: 'message.completed',
    valid: frame('message.completed', { messageId: 'm_1', part: 'text' }, 't_1'),
    invalid: frame('message.completed', { messageId: 'm_1', part: 42 }, 't_1'),
    why: 'part is not a string enum',
  },
  {
    type: 'tool.call.created',
    valid: frame('tool.call.created', { ...tool, input: { path: '/w/a.txt' } }, 't_1'),
    invalid: frame('tool.call.created', { ...tool, effect: 'delete' }, 't_1'),
    why: 'effect is not read|write|execute|network',
  },
  {
    type: 'tool.call.running',
    valid: frame('tool.call.running', tool, 't_1'),
    invalid: frame('tool.call.running', { callId: 'c_1', tool: 'read-file', effect: 'read' }, 't_1'),
    why: 'missing target',
  },
  {
    type: 'tool.call.completed',
    valid: frame('tool.call.completed', { ...tool, durationMs: 12, summary: '3 lines' }, 't_1'),
    invalid: frame('tool.call.completed', { ...tool, durationMs: 12 }, 't_1'),
    why: 'missing summary',
  },
  {
    type: 'tool.call.failed',
    valid: frame('tool.call.failed', { ...tool, durationMs: 12, error: { code: 'INVALID_PATH', message: 'no' } }, 't_1'),
    invalid: frame('tool.call.failed', { ...tool, durationMs: -1, error: { code: 'X', message: 'no' } }, 't_1'),
    why: 'durationMs is negative',
  },
  {
    type: 'approval.requested',
    valid: frame('approval.requested', { approvalId: 'a_1', callId: 'c_1', title: 'run', command: 'ls', reason: 'execute', options: ['allow-once', 'deny'] }, 't_1'),
    invalid: frame('approval.requested', { approvalId: 'a_1', callId: 'c_1', title: 'run', reason: 'execute', options: ['allow-once', 'maybe'] }, 't_1'),
    why: 'options has an invalid entry',
  },
  {
    type: 'approval.resolved',
    valid: frame('approval.resolved', { approvalId: 'a_1', decision: 'deny', by: 'user' }, 't_1'),
    invalid: frame('approval.resolved', { approvalId: 'a_1', decision: 'deny', by: 'model' }, 't_1'),
    why: 'by is not user|timeout|cancel',
  },
  {
    type: 'question.asked',
    valid: frame(
      'question.asked',
      {
        id: 'q_1',
        sessionId: 's_1',
        turnId: 't_1',
        text: 'Which plan?',
        choices: [
          { id: 'c_1', label: 'A' },
          { id: 'c_2', label: 'B' },
        ],
        cardinality: 'single',
        allowFreeText: true,
      },
      't_1',
    ),
    invalid: frame('question.asked', {
      id: 'q_1',
      sessionId: 's_1',
      turnId: 't_1',
      text: 'Which plan?',
      choices: [],
      cardinality: 'either',
      allowFreeText: true,
    }),
    why: 'cardinality is not single|multiple',
  },
  {
    type: 'question.answered',
    valid: frame('question.answered', { questionId: 'q_1', answer: { choiceIds: ['c_2'], text: 'B' } }, 't_1'),
    invalid: frame('question.answered', { questionId: 'q_1', skipped: 'yes' }, 't_1'),
    why: 'skipped is not boolean',
  },
  {
    type: 'context.compacted',
    valid: frame('context.compacted', { summary: '…', droppedMessages: 4 }),
    invalid: frame('context.compacted', { summary: '…', droppedMessages: -5 }),
    why: 'droppedMessages is negative',
  },
  {
    type: 'usage.updated',
    valid: frame('usage.updated', { inputTokens: 100, outputTokens: 20, contextWindow: 128000 }),
    invalid: frame('usage.updated', { inputTokens: 100, outputTokens: 20, contextWindow: 0 }),
    why: 'contextWindow is not positive',
  },
  {
    type: 'run.updated',
    valid: frame('run.updated', { runId: 'r_1', status: 'running', currentStep: 'fetch' }),
    invalid: frame('run.updated', { status: 'running' }),
    why: 'missing runId',
  },
  {
    type: 'run.step.updated',
    valid: frame('run.step.updated', { runId: 'r_1', stepId: 'st_1', status: 'done' }),
    invalid: frame('run.step.updated', { runId: 'r_1', status: 'done' }),
    why: 'missing stepId',
  },
  {
    type: 'notification.created',
    valid: frame('notification.created', { notificationId: 'n_1', level: 'info', title: 'done' }),
    invalid: frame('notification.created', { notificationId: 'n_1', level: 'info' }),
    why: 'missing title',
  },
  {
    type: 'mcp.server.updated',
    valid: frame('mcp.server.updated', { serverId: 'srv_1', status: 'connected' }),
    invalid: frame('mcp.server.updated', { serverId: 'srv_1' }),
    why: 'missing status',
  },
  {
    type: 'file.changed',
    valid: frame('file.changed', { path: '/w/a.txt', kind: 'modified', additions: 12, deletions: 3 }),
    invalid: frame('file.changed', { path: '/w/a.txt', kind: 'renamed', additions: 0, deletions: 0 }),
    why: 'kind is not added|modified|removed',
  },
  {
    // 〔2026-12-13 · S-10 R22〕run-caused model spend, one frame per request, in the RUN log.
    type: 'run.usage',
    valid: frame('run.usage', { runId: 'r_1', inputTokens: 120, outputTokens: 45 }),
    invalid: frame('run.usage', { runId: 'r_1', inputTokens: -1, outputTokens: 0 }),
    why: 'inputTokens is negative',
  },
]

describe('event schemas', () => {
  // 27 → 29: `account.updated`/`store.changed` (R10); 29 → 30: `run.usage` (S-10 R22, 2026-12-13).
  it('covers the 30 event types exactly once', () => {
    expect(EventTypes).toHaveLength(30)
    expect(new Set(EventTypes).size).toBe(30)
  })

  for (const { type, valid } of SAMPLES) {
    it(`accepts a valid ${type}`, () => {
      expect(EventSchema.safeParse(valid).success).toBe(true)
    })
  }

  for (const { type, invalid, why } of SAMPLES) {
    it(`rejects an invalid ${type} (${why})`, () => {
      expect(EventSchema.safeParse(invalid).success).toBe(false)
    })
  }

  it('rejects an unknown type outright', () => {
    expect(EventSchema.safeParse(frame('nope.nope' as EventType, {})).success).toBe(false)
  })

  describe('run.usage (S-10 R22, 2026-12-13 补)', () => {
    it('accepts the optional model attribution and rejects bad token counts or unknown fields', () => {
      expect(EventSchema.safeParse(frame('run.usage', { runId: 'r_1', inputTokens: 10, outputTokens: 2, modelId: 'm-alpha' })).success).toBe(true)
      expect(EventSchema.safeParse(frame('run.usage', { runId: 'r_1', inputTokens: 1.5, outputTokens: 0 })).success).toBe(false)
      expect(EventSchema.safeParse(frame('run.usage', { runId: 'r_1', inputTokens: Number.NaN, outputTokens: 0 })).success).toBe(false)
      expect(EventSchema.safeParse(frame('run.usage', { runId: 'r_1', inputTokens: 1, outputTokens: 0, vendor: 'x' })).success).toBe(false)
    })
  })

  describe('new optional payload fields (§3.3)', () => {
    it('turn.started accepts input with text, attachments and mentions', () => {
      const result = EventSchema.safeParse(
        frame('turn.started', { turnId: 't_1', input: { text: 'hi', attachments: ['a.txt'], mentions: ['@m'] } }, 't_1'),
      )
      expect(result.success).toBe(true)
    })

    it('rejects turn.started input without text', () => {
      const result = EventSchema.safeParse(
        frame('turn.started', { turnId: 't_1', input: { attachments: [], mentions: [] } }, 't_1'),
      )
      expect(result.success).toBe(false)
    })

    it('turn.started attachments accept bare ids and {id,name,mediaType} objects', () => {
      const result = EventSchema.safeParse(
        frame(
          'turn.started',
          {
            turnId: 't_1',
            input: {
              text: 'hi',
              attachments: ['at_1', { id: 'at_2', name: '截图.png', mediaType: 'image/png' }],
            },
          },
          't_1',
        ),
      )
      expect(result.success).toBe(true)
    })

    it('rejects attachment objects without id or with unknown fields', () => {
      const missingId = EventSchema.safeParse(
        frame('turn.started', { turnId: 't_1', input: { text: 'hi', attachments: [{ name: 'x.png' }] } }, 't_1'),
      )
      expect(missingId.success).toBe(false)
      const unknownField = EventSchema.safeParse(
        frame('turn.started', { turnId: 't_1', input: { text: 'hi', attachments: [{ id: 'at_1', size: 3 }] } }, 't_1'),
      )
      expect(unknownField.success).toBe(false)
    })

    it('turn.completed accepts a non-negative durationMs', () => {
      const result = EventSchema.safeParse(
        frame('turn.completed', { turnId: 't_1', usage: { inputTokens: 1, outputTokens: 1 }, durationMs: 900 }, 't_1'),
      )
      expect(result.success).toBe(true)
    })

    it('rejects a negative turn.completed durationMs', () => {
      const result = EventSchema.safeParse(
        frame('turn.completed', { turnId: 't_1', usage: { inputTokens: 1, outputTokens: 1 }, durationMs: -1 }, 't_1'),
      )
      expect(result.success).toBe(false)
    })

    it('message.completed accepts a non-negative durationMs', () => {
      const result = EventSchema.safeParse(
        frame('message.completed', { messageId: 'm_1', part: 'text', durationMs: 42 }, 't_1'),
      )
      expect(result.success).toBe(true)
    })

    it('rejects a negative message.completed durationMs', () => {
      const result = EventSchema.safeParse(
        frame('message.completed', { messageId: 'm_1', part: 'text', durationMs: -3 }, 't_1'),
      )
      expect(result.success).toBe(false)
    })

    it('notification.created accepts an optional kind〔2026-12-03 收尾卡〕', () => {
      const withKind = EventSchema.safeParse(
        frame('notification.created', { notificationId: 'n_1', level: 'warning', kind: 'approval', title: 'Approval required' }),
      )
      expect(withKind.success).toBe(true)
      // Legacy frames without the field stay valid (additive-optional).
      const withoutKind = EventSchema.safeParse(
        frame('notification.created', { notificationId: 'n_1', level: 'info', title: 'done' }),
      )
      expect(withoutKind.success).toBe(true)
    })

    it('rejects a notification.created kind outside approval|runFailed|info', () => {
      const result = EventSchema.safeParse(
        frame('notification.created', { notificationId: 'n_1', level: 'info', kind: 'urgent', title: 'x' }),
      )
      expect(result.success).toBe(false)
    })
  })

  describe('approval.requested kind/form (S-07 R17)', () => {
    it('frames without kind stay valid — kind defaults to "tool" by convention', () => {
      const legacy = frame('approval.requested', {
        approvalId: 'a_1',
        callId: 'c_1',
        title: '运行命令',
        command: 'yarn test',
        reason: 'needs approval',
        options: ['allow-once', 'deny'],
      })
      expect(EventSchema.safeParse(legacy).success).toBe(true)
    })

    it('accepts kind "sampling" without a form', () => {
      const sampling = frame('approval.requested', {
        approvalId: 'a_9',
        callId: 'c_9',
        title: 'echo wants one model call',
        reason: 'MCP sampling request',
        options: ['allow-once', 'deny'],
        kind: 'sampling',
      })
      expect(EventSchema.safeParse(sampling).success).toBe(true)
    })

    it('accepts kind "form" only together with message + requestedSchema', () => {
      const form = frame('approval.requested', {
        approvalId: 'a_10',
        callId: 'c_10',
        title: 'echo asks for details',
        reason: 'MCP elicitation request',
        options: ['allow-once', 'deny'],
        kind: 'form',
        form: {
          message: 'GitHub username?',
          requestedSchema: { type: 'object', properties: { name: { type: 'string' } } },
        },
      })
      expect(EventSchema.safeParse(form).success).toBe(true)
      const noForm = EventSchema.safeParse(
        frame('approval.requested', {
          approvalId: 'a_10',
          callId: 'c_10',
          title: 'x',
          reason: 'y',
          options: ['allow-once', 'deny'],
          kind: 'form',
        }),
      )
      expect(noForm.success).toBe(true) // kind may appear alone; form is independently optional
      const badForm = EventSchema.safeParse(
        frame('approval.requested', {
          approvalId: 'a_10',
          callId: 'c_10',
          title: 'x',
          reason: 'y',
          options: ['allow-once', 'deny'],
          kind: 'form',
          form: { requestedSchema: {} },
        }),
      )
      expect(badForm.success).toBe(false)
      const unknownKind = EventSchema.safeParse(
        frame('approval.requested', {
          approvalId: 'a_10',
          callId: 'c_10',
          title: 'x',
          reason: 'y',
          options: ['allow-once', 'deny'],
          kind: 'popup',
        }),
      )
      expect(unknownKind.success).toBe(false)
    })
  })

  describe('file.changed line counts (S-04)', () => {
    it('accepts the four-field payload of S-04 E15', () => {
      const result = EventSchema.safeParse(
        frame('file.changed', { path: 'src/a.ts', kind: 'modified', additions: 12, deletions: 3 }),
      )
      expect(result.success).toBe(true)
    })

    it('rejects a payload missing additions or deletions (required, no legacy frames)', () => {
      const missingAdditions = EventSchema.safeParse(
        frame('file.changed', { path: 'src/a.ts', kind: 'modified', deletions: 3 }),
      )
      expect(missingAdditions.success).toBe(false)
      const missingDeletions = EventSchema.safeParse(
        frame('file.changed', { path: 'src/a.ts', kind: 'modified', additions: 12 }),
      )
      expect(missingDeletions.success).toBe(false)
    })

    it('rejects negative or fractional line counts', () => {
      const negative = EventSchema.safeParse(
        frame('file.changed', { path: 'src/a.ts', kind: 'modified', additions: -1, deletions: 0 }),
      )
      expect(negative.success).toBe(false)
      const fractional = EventSchema.safeParse(
        frame('file.changed', { path: 'src/a.ts', kind: 'removed', additions: 0, deletions: 1.5 }),
      )
      expect(fractional.success).toBe(false)
    })
  })

  describe('usage optional breakdowns (providers S-06 R19)', () => {
    it('usage.updated accepts frames with cachedInputTokens and reasoningTokens', () => {
      const result = EventSchema.safeParse(
        frame('usage.updated', {
          inputTokens: 100,
          outputTokens: 20,
          contextWindow: 128000,
          cachedInputTokens: 64,
          reasoningTokens: 8,
        }),
      )
      expect(result.success).toBe(true)
      if (result.success && result.data.type === 'usage.updated') {
        expect(result.data.payload.cachedInputTokens).toBe(64)
        expect(result.data.payload.reasoningTokens).toBe(8)
      }
    })

    it('turn.completed usage accepts the same optional fields', () => {
      const result = EventSchema.safeParse(
        frame(
          'turn.completed',
          { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 4, reasoningTokens: 2 } },
          't_1',
        ),
      )
      expect(result.success).toBe(true)
      if (result.success && result.data.type === 'turn.completed') {
        expect(result.data.payload.usage.cachedInputTokens).toBe(4)
        expect(result.data.payload.usage.reasoningTokens).toBe(2)
      }
    })

    it('accepts both shapes: frames without the fields stay valid and leave them undefined', () => {
      const usageUpdated = EventSchema.parse(
        frame('usage.updated', { inputTokens: 100, outputTokens: 20, contextWindow: 128000 }),
      )
      if (usageUpdated.type === 'usage.updated') {
        expect(usageUpdated.payload.cachedInputTokens).toBeUndefined()
        expect(usageUpdated.payload.reasoningTokens).toBeUndefined()
      }
      const turn = EventSchema.parse(
        frame('turn.completed', { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 5 } }, 't_1'),
      )
      if (turn.type === 'turn.completed') {
        expect(turn.payload.usage.cachedInputTokens).toBeUndefined()
        expect(turn.payload.usage.reasoningTokens).toBeUndefined()
      }
    })

    it('rejects negative, fractional and NaN breakdowns (zero-safe, never NaN)', () => {
      for (const breakdown of [
        { cachedInputTokens: -1 },
        { reasoningTokens: -1 },
        { cachedInputTokens: 1.5 },
        { reasoningTokens: Number.NaN },
      ]) {
        const result = EventSchema.safeParse(
          frame('usage.updated', { inputTokens: 1, outputTokens: 1, contextWindow: 1000, ...breakdown }),
        )
        expect(result.success).toBe(false)
      }
    })
  })
})
