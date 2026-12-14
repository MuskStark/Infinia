import { describe, expect, it } from 'vitest'

import {
  CreateSessionBodySchema,
  RewindBodySchema,
  SendMessageBodySchema,
  SessionSchema,
  TurnSchema,
  UpdateSessionBodySchema,
  UpdateQueuedTurnBodySchema,
} from './index.js'

// S-15 examples E2 (session created), E5/E6 (patch + confirm), E9 (queued
// turn), plus the negative shapes the route table forbids.

const E2_SESSION = {
  id: 's_01',
  title: '周报',
  model: null,
  sandbox: 'workspace-write',
  approvalPolicy: 'on-request',
  pinned: false,
  archived: false,
  status: 'idle',
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
  projectId: null,
} as const

describe('SessionSchema', () => {
  it('accepts the full-field session of example E2', () => {
    const parsed = SessionSchema.safeParse(E2_SESSION)
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.status).toBe('idle')
  })

  it('rejects unknown sandbox levels and wrong id prefixes', () => {
    expect(SessionSchema.safeParse({ ...E2_SESSION, sandbox: 'everything' }).success).toBe(false)
    expect(SessionSchema.safeParse({ ...E2_SESSION, id: 'session_01' }).success).toBe(false)
    expect(SessionSchema.safeParse({ ...E2_SESSION, status: 'queued' }).success).toBe(false)
  })

  it('requires projectId (specs/projects R3): string or null, never absent', () => {
    expect(SessionSchema.safeParse(E2_SESSION).success).toBe(true)
    expect(SessionSchema.safeParse({ ...E2_SESSION, projectId: 'p_a' }).success).toBe(true)
    const missing = { ...E2_SESSION } as Record<string, unknown>
    delete missing['projectId']
    expect(SessionSchema.safeParse(missing).success).toBe(false)
  })

  it('accepts the S-04 R23 reasoningEffort enum and null, rejects unknown levels', () => {
    expect(SessionSchema.safeParse({ ...E2_SESSION, reasoningEffort: 'high' }).success).toBe(true)
    expect(SessionSchema.safeParse({ ...E2_SESSION, reasoningEffort: null }).success).toBe(true)
    expect(SessionSchema.safeParse({ ...E2_SESSION, reasoningEffort: 'extreme' }).success).toBe(false)
  })
})

describe('CreateSessionBodySchema', () => {
  it('accepts the E2 request `{title}` and an empty body', () => {
    expect(CreateSessionBodySchema.safeParse({ title: '周报' }).success).toBe(true)
    expect(CreateSessionBodySchema.safeParse({}).success).toBe(true)
  })

  it('accepts the specs/projects R3 `projectId` and rejects unknown fields (R6)', () => {
    expect(CreateSessionBodySchema.safeParse({ projectId: 'p_a' }).success).toBe(true)
    expect(CreateSessionBodySchema.safeParse({ temperature: 1 }).success).toBe(false)
  })

  it('accepts the S-04 R23 reasoningEffort and rejects unknown levels', () => {
    expect(CreateSessionBodySchema.safeParse({ reasoningEffort: 'low' }).success).toBe(true)
    expect(CreateSessionBodySchema.safeParse({ reasoningEffort: null }).success).toBe(true)
    expect(CreateSessionBodySchema.safeParse({ reasoningEffort: 'extreme' }).success).toBe(false)
  })
})

describe('UpdateSessionBodySchema', () => {
  it('accepts the E4 rename+pin and the E6 confirmed escalation', () => {
    expect(UpdateSessionBodySchema.safeParse({ title: '新标题', pinned: true }).success).toBe(true)
    expect(UpdateSessionBodySchema.safeParse({ sandbox: 'full-access', confirm: true }).success)
      .toBe(true)
  })

  it('accepts the E5 unconfirmed escalation (server rejects it, not the schema)', () => {
    expect(UpdateSessionBodySchema.safeParse({ sandbox: 'full-access' }).success).toBe(true)
  })

  it('accepts the S-04 R23 reasoningEffort patch and null reset, rejects unknown levels', () => {
    expect(UpdateSessionBodySchema.safeParse({ reasoningEffort: 'high' }).success).toBe(true)
    expect(UpdateSessionBodySchema.safeParse({ reasoningEffort: null }).success).toBe(true)
    expect(UpdateSessionBodySchema.safeParse({ reasoningEffort: 'extreme' }).success).toBe(false)
  })
})

describe('SendMessageBodySchema', () => {
  it('accepts the E7 minimal body and the E9 queued body', () => {
    expect(SendMessageBodySchema.safeParse({ text: '你好' }).success).toBe(true)
    expect(SendMessageBodySchema.safeParse({ text: '排队项', mode: 'queue' }).success).toBe(true)
  })

  it('requires text and limits mode to steer/queue', () => {
    expect(SendMessageBodySchema.safeParse({}).success).toBe(false)
    expect(SendMessageBodySchema.safeParse({ text: 'x', mode: 'jump' }).success).toBe(false)
  })
})

describe('RewindBodySchema', () => {
  it('accepts the S-01 R20 body `{text, attachments?, mentions?}`', () => {
    expect(RewindBodySchema.safeParse({ text: '新问题' }).success).toBe(true)
    expect(
      RewindBodySchema.safeParse({ text: '总结这份文档', attachments: ['at_1'], mentions: ['@file:README.md'] })
        .success,
    ).toBe(true)
  })

  it('rejects an empty body and a mode field (rewind always starts a turn)', () => {
    expect(RewindBodySchema.safeParse({}).success).toBe(false)
    expect(RewindBodySchema.safeParse({ text: '新问题', mode: 'queue' }).success).toBe(false)
  })
})

describe('TurnSchema', () => {
  it('accepts the E9 queued turn with a queue position', () => {
    const parsed = TurnSchema.safeParse({
      id: 't_9',
      sessionId: 's_1',
      status: 'queued',
      queuePosition: 1,
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts a failed turn carrying the error shape of turn.failed', () => {
    expect(
      TurnSchema.safeParse({
        id: 't_2',
        sessionId: 's_1',
        status: 'failed',
        error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'boom' },
      }).success,
    ).toBe(true)
  })

  it('rejects a status outside the S-01 state machine', () => {
    expect(TurnSchema.safeParse({ id: 't_1', sessionId: 's_1', status: 'steering' }).success)
      .toBe(false)
  })

  it('accepts the cancelled turn a POST …/cancel produces (S-15 R30)', () => {
    expect(TurnSchema.safeParse({ id: 't_1', sessionId: 's_1', status: 'cancelled' }).success)
      .toBe(true)
  })

  it('rejects unknown fields on a cancelled turn (R6)', () => {
    expect(
      TurnSchema.safeParse({ id: 't_1', sessionId: 's_1', status: 'cancelled', reason: 'user' })
        .success,
    ).toBe(false)
  })
})

describe('UpdateQueuedTurnBodySchema', () => {
  it('requires the new text (R10)', () => {
    expect(UpdateQueuedTurnBodySchema.safeParse({ text: '改文本' }).success).toBe(true)
    expect(UpdateQueuedTurnBodySchema.safeParse({}).success).toBe(false)
  })
})
