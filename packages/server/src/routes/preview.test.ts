import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'

import type { FastifyInstance } from 'fastify'

import { createApp } from '../app.js'
import { installErrorHandler } from '../errors.js'
import { FakeSessionService, sessionState, T0 } from './session-test-support.js'
import { registerPreviewRoutes, type PreviewRouteDeps } from './preview.js'

/**
 * `GET /api/v1/sessions/:id/preview` (specs/http R48, card W-A): the hover
 * preview's two excerpts exported from the fold — first user text and last
 * assistant text part, whitespace-folded to single spaces and
 * code-point-truncated to 200; absent texts are `null`; read-only.
 */

function appWith(deps: PreviewRouteDeps): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerPreviewRoutes(app, deps)
  return app
}

describe('GET /api/v1/sessions/:id/preview', () => {
  it('folds whitespace to single spaces and caps each field at 200 code points', async () => {
    const sessions = new FakeSessionService()
    sessions.seed(
      sessionState({
        timeline: [
          { kind: 'user', turnId: 't_1', text: '帮我写一个脚本\n\n注意  换行', ts: T0 },
          { kind: 'message', messageId: 'm_1', ts: T0 },
          { kind: 'user', turnId: 't_2', text: 'a later user text never shows up', ts: T0 },
        ],
        parts: [
          { messageId: 'm_1', part: 'text', text: 'a'.repeat(260), done: true, startedAt: T0, endedAt: T0, durationMs: 0 },
          { messageId: 'm_1', part: 'reasoning', text: 'never a preview source', done: true, startedAt: T0, endedAt: T0, durationMs: 0 },
        ],
      }),
    )
    const app = appWith({ sessions })
    const response = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/preview' })
    expect(response.statusCode).toBe(200)
    const body = response.json() as { firstUserText: string; lastAssistantText: string }
    expect(body.firstUserText).toBe('帮我写一个脚本 注意 换行')
    expect(body.lastAssistantText).toHaveLength(200)
  })

  it('caps by code points, not UTF-16 units', async () => {
    const sessions = new FakeSessionService()
    // 150 astral code points are 300 UTF-16 units — under the code-point cap,
    // so nothing is cut (a UTF-16-unit cap would have kept only 100).
    sessions.seed(
      sessionState({
        timeline: [{ kind: 'user', turnId: 't_1', text: '🙂'.repeat(150), ts: T0 }],
        parts: [],
      }),
    )
    const app = appWith({ sessions })
    const response = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/preview' })
    const body = response.json() as { firstUserText: string }
    expect([...body.firstUserText]).toHaveLength(150)
    expect([...body.firstUserText][0]).toBe('🙂')
    // 250 astral code points ARE over the cap: exactly 200 code points remain.
    sessions.seed(
      sessionState({
        timeline: [{ kind: 'user', turnId: 't_1', text: '🙂'.repeat(250), ts: T0 }],
        parts: [],
      }),
    )
    const capped = await appWith({ sessions }).inject({ method: 'GET', url: '/api/v1/sessions/s_1/preview' })
    const cappedBody = capped.json() as { firstUserText: string }
    expect([...cappedBody.firstUserText]).toHaveLength(200)
    expect(cappedBody.firstUserText.length).toBe(400)
  })

  it('answers null fields for an empty session', async () => {
    const sessions = new FakeSessionService()
    sessions.seed(sessionState())
    const app = appWith({ sessions })
    const response = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_1/preview' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ firstUserText: null, lastAssistantText: null })
  })

  it('answers 404 SESSION_NOT_FOUND for an unknown session', async () => {
    const sessions = new FakeSessionService()
    const app = appWith({ sessions })
    const response = await app.inject({ method: 'GET', url: '/api/v1/sessions/s_missing/preview' })
    expect(response.statusCode).toBe(404)
    expect(response.json().error.code).toBe('SESSION_NOT_FOUND')
  })

  it('is registered when the composition root passes the fold reader (real-app regression)', async () => {
    const sessions = new FakeSessionService()
    sessions.seed(
      sessionState({
        timeline: [{ kind: 'user', turnId: 't_1', text: '第一条', ts: T0 }],
        parts: [{ messageId: 'm_1', part: 'text', text: '最后一条', done: true, startedAt: T0, endedAt: T0, durationMs: 0 }],
      }),
    )
    const app = createApp({
      token: 't0k3n',
      replay: async () => [],
      subscribe: () => () => {},
      preview: { sessions },
    })
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/sessions/s_1/preview',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ firstUserText: '第一条', lastAssistantText: '最后一条' })
  })
})
