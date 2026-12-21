import { describe, expect, it } from 'vitest'

import type { FastifyInstance } from 'fastify'

import { registerSessionRoutes } from './sessions.js'
import { T0, buildTestApp, call, makeDeps, sessionState } from './session-test-support.js'
import type { TestDeps } from './session-test-support.js'

/** S-15 examples for the turn routes: E7–E11, E22–E27, R9–R11, R19–R20, R30–R31. */
function appWithDeps(): TestDeps & { app: FastifyInstance } {
  const test = makeDeps()
  const app = buildTestApp((instance) => {
    registerSessionRoutes(instance, test.deps)
  })
  return { ...test, app }
}

describe('POST /api/v1/sessions/:id/messages (S-15 E7–E10, R9/R11)', () => {
  // R20 宿主接线 (specs/workflow R20〔2026-12-13 补〕, RULES R22): a closed
  // budget gate refuses every message entry with 429 BUDGET_EXHAUSTED before
  // any turn starts — the same code the run gate answers with.
  it('answers 429 BUDGET_EXHAUSTED when the budget gate is closed (R20)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.budgetOpen = false
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '你好' })
    expect(res.statusCode).toBe(429)
    expect(res.json().error.code).toBe('BUDGET_EXHAUSTED')
    expect(test.sessions.started).toHaveLength(0)

    test.sessions.markBusy('s_1')
    const steer = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '插队', mode: 'steer' })
    expect(steer.statusCode).toBe(429)
    const queue = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '排队', mode: 'queue' })
    expect(queue.statusCode).toBe(429)

    const edit = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_9/edit', { text: '改写' })
    expect(edit.statusCode).toBe(429)
    expect(edit.json().error.code).toBe('BUDGET_EXHAUSTED')
  })

  it('starts a turn on an idle session and answers 201 Turn running (E7)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '你好' })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({ id: 't_1', sessionId: 's_1', status: 'running' })
    expect(test.sessions.started).toEqual([{ sessionId: 's_1', input: { text: '你好' } }])
  })

  it('answers 409 SESSION_BUSY without creating a turn when busy and mode is absent (E8)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.markBusy('s_1')
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '再来' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('SESSION_BUSY')
    expect(test.sessions.started).toHaveLength(0)
  })

  it('queues when busy with mode "queue" and reports the position (E9)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.markBusy('s_1')
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '排队项', mode: 'queue' })
    expect(res.statusCode).toBe(202)
    const body = res.json() as { sessionId: string; status: string; queuePosition: number }
    expect(body.status).toBe('queued')
    expect(body.queuePosition).toBe(1)
    expect(body.sessionId).toBe('s_1')
  })

  it('accepts mode "steer" while busy with 202 Turn(queued) (R9, S-01 R12)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.markBusy('s_1')
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '插队', mode: 'steer' })
    expect(res.statusCode).toBe(202)
    expect((res.json() as { status: string }).status).toBe('queued')
  })

  it('answers 422 UNPROCESSABLE_SESSION_IDLE when idle and mode is given (E10)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '插队', mode: 'steer' })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_SESSION_IDLE')
  })

  it('answers 422 UNPROCESSABLE_SESSION_IDLE for an idle queue request too (R9)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: 'x', mode: 'queue' })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_SESSION_IDLE')
  })

  it('answers 422 UNPROCESSABLE_NO_MODEL when no model resolves (R11)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.setModelAvailable(false)
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '你好' })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_NO_MODEL')
  })

  it('rejects a reference to an unuploaded attachment with 400 INVALID_ATTACHMENTS (R7)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', {
      text: '看这个',
      attachments: ['at_missing'],
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ATTACHMENTS')
    expect(res.json().error.details).toEqual({ path: 'attachments' })
  })

  it('passes uploaded attachment ids and mentions through to the service', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const upload = await test.uploads.save({ name: 'f.txt', mediaType: 'text/plain', data: new Uint8Array([1]) })
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', {
      text: '看这个',
      attachments: [upload.id],
      mentions: ['@f.txt'],
    })
    expect(res.statusCode).toBe(201)
    // Card V-F: the route enriches each id into {id, name, mediaType} from the
    // upload store so the turn.started input carries the real file.
    expect(test.sessions.started[0]?.input.attachments).toEqual([
      { id: upload.id, name: 'f.txt', mediaType: 'text/plain' },
    ])
    expect(test.sessions.started[0]?.input.mentions).toEqual(['@f.txt'])
  })

  it('rejects a malformed body with 400 INVALID_BODY (R6)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const wrongType = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: 5 })
    expect(wrongType.statusCode).toBe(400)
    expect(wrongType.json().error.code).toBe('INVALID_BODY')
    expect(wrongType.json().error.details).toEqual({ path: 'text' })
    const unknown = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: 'x', other: true })
    expect(unknown.json().error.details).toEqual({ path: 'other' })
  })

  it('answers 404 SESSION_NOT_FOUND for a missing session (R7)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_missing/messages', { text: 'x' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })
})

describe('queue management (S-15 R10, E11)', () => {
  async function appWithQueuedTurn(): Promise<TestDeps & { app: FastifyInstance; turnId: string }> {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.markBusy('s_1')
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages', { text: '排队项', mode: 'queue' })
    expect(res.statusCode).toBe(202)
    const turnId = (res.json() as { id: string }).id
    return { ...test, turnId }
  }

  it('drops a queued turn with 204 (E11)', async () => {
    const test = await appWithQueuedTurn()
    const res = await call(test.app, 'DELETE', `/api/v1/sessions/s_1/queue/${test.turnId}`)
    expect(res.statusCode).toBe(204)
    const state = test.sessions.get('s_1')
    expect(state.queue).toHaveLength(0)
  })

  it('edits the queued text with 200 Turn(queued) (R10)', async () => {
    const test = await appWithQueuedTurn()
    const res = await call(test.app, 'PATCH', `/api/v1/sessions/s_1/queue/${test.turnId}`, { text: '新文本' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ id: test.turnId, sessionId: 's_1', status: 'queued', queuePosition: 1 })
    expect(test.sessions.get('s_1').queue[0]?.text).toBe('新文本')
  })

  it('promotes a queued turn with 204 (R10)', async () => {
    const test = await appWithQueuedTurn()
    const res = await call(test.app, 'POST', `/api/v1/sessions/s_1/queue/${test.turnId}/steer`)
    expect(res.statusCode).toBe(204)
  })

  it('answers 404 QUEUED_TURN_NOT_FOUND for unknown queue targets (R10)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.markBusy('s_1')
    const patched = await call(test.app, 'PATCH', '/api/v1/sessions/s_1/queue/t_99', { text: 'x' })
    expect(patched.statusCode).toBe(404)
    expect(patched.json().error.code).toBe('QUEUED_TURN_NOT_FOUND')
    const steered = await call(test.app, 'POST', '/api/v1/sessions/s_1/queue/t_99/steer')
    expect(steered.statusCode).toBe(404)
    const dropped = await call(test.app, 'DELETE', '/api/v1/sessions/s_1/queue/t_99')
    expect(dropped.statusCode).toBe(404)
  })
})

describe('POST /api/v1/sessions/:id/cancel (S-15 E22/E23, R30)', () => {
  it('cancels the active turn with 204 (E22)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.markBusy('s_1')
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/cancel')
    expect(res.statusCode).toBe(204)
    expect(test.sessions.get('s_1').status).toBe('idle')
  })

  it('answers 422 UNPROCESSABLE_SESSION_IDLE when idle (E23/R30)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/cancel')
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('UNPROCESSABLE_SESSION_IDLE')
  })

  it('answers 404 SESSION_NOT_FOUND for a missing session (R30)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_missing/cancel')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })
})

describe('POST /api/v1/sessions/:id/clear and GET …/export (R19/R20)', () => {
  it('clears the session with 204 (R20)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/clear')
    expect(res.statusCode).toBe(204)
    expect(test.sessions.cleared).toEqual(['s_1'])
  })

  it('answers 404 when clearing a missing session (R20)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_missing/clear')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })

  it('exports the session log fold as text/markdown provided by the service (R19)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ title: '周报' }))
    const res = await call(test.app, 'GET', '/api/v1/sessions/s_1/export')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/markdown; charset=utf-8')
    expect(res.body).toBe('# 周报\n')
    expect(test.sessions.exported).toEqual(['s_1'])
  })

  it('answers 404 when exporting a missing session (R19)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/sessions/s_missing/export')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })
})

describe('POST /api/v1/sessions/:id/messages/:turnId/edit (S-15 E26/E27, R31)', () => {
  it('rewinds to the target turn and starts a new one with 201 (E26)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ turnStartedAt: { t_3: T0 } }))
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_3/edit', { text: '改成这样' })
    expect(res.statusCode).toBe(201)
    const body = res.json() as { id: string; status: string; sessionId: string }
    expect(body.status).toBe('running')
    expect(body.sessionId).toBe('s_1')
    expect(body.id).not.toBe('t_3')
    expect(test.sessions.started[0]?.input.text).toBe('改成这样')
  })

  it('answers 409 SESSION_BUSY when the session is running (E27/R31)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    test.sessions.markBusy('s_1')
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_4/edit', { text: 'x' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('SESSION_BUSY')
  })

  it('answers 409 SESSION_BUSY for a queued target (R31: use the queue routes)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ queue: [{ turnId: 't_5', position: 1, text: 'queued' }] }))
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_5/edit', { text: 'x' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('SESSION_BUSY')
  })

  it('answers 404 TURN_NOT_FOUND for a turn that is not in the session (R31)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_99/edit', { text: 'x' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('TURN_NOT_FOUND')
  })

  it('rejects an empty text with 400 INVALID_BODY (R31: 非空)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ turnStartedAt: { t_3: T0 } }))
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_3/edit', { text: '' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(res.json().error.details).toEqual({ path: 'text' })
  })

  it('answers 404 SESSION_NOT_FOUND for a missing session (R7)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_missing/messages/t_1/edit', { text: 'x' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })

  it('enriches a stored attachment id into the resent input (specs/web R166, card W-A)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ turnStartedAt: { t_3: T0 } }))
    const stored = await test.deps.uploads.save({ name: 'chart.png', mediaType: 'image/png', data: new Uint8Array([1, 2, 3]) })
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_3/edit', {
      text: '再看这张图',
      attachments: [stored.id],
    })
    expect(res.statusCode).toBe(201)
    expect(test.sessions.started[0]?.input.attachments).toEqual([
      { id: stored.id, name: 'chart.png', mediaType: 'image/png' },
    ])
  })

  it('rejects an unknown attachment id with 400 INVALID_ATTACHMENTS (specs/web R166)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ turnStartedAt: { t_3: T0 } }))
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_3/edit', {
      text: 'x',
      attachments: ['at_missing'],
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ATTACHMENTS')
    expect(test.sessions.started).toEqual([])
  })

  it('parses the `{text}`-only body with attachments absent (specs/http R31)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ turnStartedAt: { t_3: T0 } }))
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_3/edit', { text: '纯文本' })
    expect(res.statusCode).toBe(201)
    expect(test.sessions.started[0]?.input).toEqual({ text: '纯文本' })
  })

  it('rejects a body with mentions — the strict object never accepts them (specs/http R31/R43 amendment)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ turnStartedAt: { t_3: T0 } }))
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_3/edit', {
      text: 'x',
      mentions: ['@file:README.md'],
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(test.sessions.started).toEqual([])
  })
})

describe('POST /api/v1/sessions/:id/messages/:turnId/regenerate (specs/http R43 〔2026-12-13 补 · 代码审查〕)', () => {
  it('rewinds to the turn start and re-answers the ORIGINAL input with 201', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({
      turnStartedAt: { t_3: T0 },
      timeline: [{ kind: 'user', turnId: 't_3', text: '最初的问题', ts: T0 }],
    }))
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_3/regenerate')
    expect(res.statusCode).toBe(201)
    const body = res.json() as { id: string; status: string; sessionId: string }
    expect(body.status).toBe('running')
    expect(body.sessionId).toBe('s_1')
    expect(body.id).not.toBe('t_3')
    // The resent text is the turn's original user input, not an edited one.
    expect(test.sessions.started[0]?.input.text).toBe('最初的问题')
  })

  it('answers 409 SESSION_BUSY while the session is running', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({
      turnStartedAt: { t_4: T0 },
      timeline: [{ kind: 'user', turnId: 't_4', text: '已存在的问题', ts: T0 }],
    }))
    test.sessions.markBusy('s_1')
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_4/regenerate')
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('SESSION_BUSY')
  })

  it('answers 409 SESSION_BUSY for a queued target (drop it via the queue routes)', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState({ queue: [{ turnId: 't_5', position: 1, text: 'queued' }] }))
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_5/regenerate')
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('SESSION_BUSY')
  })

  it('answers 404 TURN_NOT_FOUND for an unknown turn', async () => {
    const test = appWithDeps()
    test.sessions.seed(sessionState())
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_1/messages/t_99/regenerate')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('TURN_NOT_FOUND')
  })

  it('answers 404 SESSION_NOT_FOUND for a missing session', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/sessions/s_missing/messages/t_1/regenerate')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
  })
})
