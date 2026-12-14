import { describe, expect, it } from 'vitest'
import { EventSchema, EventTypes, type EventType } from './events.js'

// Additive §3.3 payload fields of card C34 (〔2026-12-04 补〕): the
// skipped-question close frame (question.answered gains optional `skipped`,
// answer becomes optional; S-15 R42 补注 / E44) and the hook provenance on
// approvals (ResolvedBySchema gains `"hook"`; specs/hooks R15). Split out of
// events.test.ts to keep every file under the 500-line rule.
// Card P1 (specs/projects R3): the additive `session.project.set` frame.

const ISO = '2026-12-01T08:00:00.000Z'

function frame(type: EventType, payload: Record<string, unknown>, turnId: string | null = null) {
  return { seq: 1, ts: ISO, sessionId: 's_1', turnId, type, payload }
}

describe('card C34 additive payload fields', () => {
  it('question.answered accepts a skipped close frame without an answer (S-15 R42 补注 / E44)', () => {
    const result = EventSchema.safeParse(
      frame('question.answered', { questionId: 'q_2', skipped: true }, 't_1'),
    )
    expect(result.success).toBe(true)
  })

  it('question.answered still requires an answer on the answered shape, and skipped must be boolean', () => {
    const noAnswerNoSkip = EventSchema.safeParse(
      frame('question.answered', { questionId: 'q_1' }, 't_1'),
    )
    expect(noAnswerNoSkip.success).toBe(false)
    const badSkipped = EventSchema.safeParse(
      frame('question.answered', { questionId: 'q_1', skipped: 'yes' }, 't_1'),
    )
    expect(badSkipped.success).toBe(false)
    // A skipped frame never carries an answer (S-15 R42 补注: 未作答不伪造答案).
    const mixed = EventSchema.safeParse(
      frame('question.answered', { questionId: 'q_1', answer: { choiceIds: ['c_1'] }, skipped: true }, 't_1'),
    )
    expect(mixed.success).toBe(false)
  })

  it('approval.resolved accepts the additive by:"hook" provenance (specs/hooks R15 · card C34)', () => {
    const result = EventSchema.safeParse(
      frame('approval.resolved', { approvalId: 'a_1', decision: 'allow-once', by: 'hook' }, 't_1'),
    )
    expect(result.success).toBe(true)
    // The older values stay valid, unknown ones stay rejected.
    expect(EventSchema.safeParse(frame('approval.resolved', { approvalId: 'a_1', decision: 'deny', by: 'user' }, 't_1')).success).toBe(true)
    expect(EventSchema.safeParse(frame('approval.resolved', { approvalId: 'a_1', decision: 'deny', by: 'model' }, 't_1')).success).toBe(false)
  })

  it('session.project.set accepts the specs/projects R3 payload `{projectId}` (card P1)', () => {
    const result = EventSchema.safeParse(frame('session.project.set', { projectId: 'p_a' }))
    expect(result.success).toBe(true)
    // The frame is additive: older logs without it stay valid, and a payload
    // without the project id is rejected.
    expect(EventSchema.safeParse(frame('session.project.set', {})).success).toBe(false)
    expect(EventTypes).toContain('session.project.set')
  })
})

// 〔2026-12-10 修订 · specs/mcp R17/R23/R28〕: the MCP Apps additions — the
// approval kind gains `"app"` with the App-initiated call's arguments, and
// `tool.call.completed` gains the upstream `_meta` as an optional JSON object.
describe('MCP Apps additive payload fields (S-07 2026-12-10 修订)', () => {
  it('approval.requested parses with kind:"app" and the call input (E22)', () => {
    const result = EventSchema.safeParse(
      frame(
        'approval.requested',
        {
          approvalId: 'a_20',
          callId: 'app_1',
          title: 'Excel 拆分 asks to run split',
          reason: 'the Excel App calls a write-effect tool',
          options: ['allow-once', 'deny'],
          kind: 'app',
          input: { plan: { source: 'orders.xlsx' } },
        },
        't_1',
      ),
    )
    expect(result.success).toBe(true)
  })

  it('approval.requested still parses without kind and input (backwards compatible)', () => {
    const result = EventSchema.safeParse(
      frame('approval.requested', {
        approvalId: 'a_1',
        callId: 'c_1',
        title: 'Run command',
        reason: 'execute/outside requires approval',
        options: ['allow-once', 'allow-always', 'deny'],
      }),
    )
    expect(result.success).toBe(true)
    // The older kinds stay valid; `input` rides any kind but is documented as
    // a `kind:"app"`-only field.
    expect(
      EventSchema.safeParse(
        frame('approval.requested', {
          approvalId: 'a_2',
          callId: 'c_2',
          title: 'sampling',
          reason: 'the server borrows the model',
          options: ['allow-once', 'deny'],
          kind: 'sampling',
        }),
      ).success,
    ).toBe(true)
    expect(
      EventSchema.safeParse(
        frame('approval.requested', {
          approvalId: 'a_3',
          callId: 'c_3',
          title: 'x',
          reason: 'y',
          options: ['allow-once', 'deny'],
          kind: 'survey',
        }),
      ).success,
    ).toBe(false)
  })

  it('tool.call.completed parses with the R23 meta object', () => {
    const withMeta = EventSchema.safeParse(
      frame(
        'tool.call.completed',
        {
          callId: 'c_9',
          tool: 'mcp__m1__analyze',
          effect: 'read',
          target: 'orders.xlsx',
          durationMs: 12,
          summary: 'analyzed the workbook',
          output: { sheets: [] },
          meta: { ui: { resourceUri: 'ui://x/wizard' } },
        },
        't_9',
      ),
    )
    expect(withMeta.success).toBe(true)
  })

  it('tool.call.completed still parses without meta (absent-able, R23)', () => {
    const withoutMeta = EventSchema.safeParse(
      frame(
        'tool.call.completed',
        {
          callId: 'c_10',
          tool: 'read-file',
          effect: 'read',
          target: 'a.md',
          durationMs: 3,
          summary: 'read a.md',
          output: { content: 'text' },
        },
        't_10',
      ),
    )
    expect(withoutMeta.success).toBe(true)
  })
})
