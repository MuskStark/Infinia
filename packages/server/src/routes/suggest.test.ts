import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'

import type { FastifyInstance } from 'fastify'

import { createApp } from '../app.js'
import { installErrorHandler } from '../errors.js'
import { FakeSessionService, sessionState, T0 } from './session-test-support.js'
import { registerSuggestRoutes, suggestEntries, type SuggestRouteDeps } from './suggest.js'

/**
 * `POST /api/v1/sessions/:id/suggest` (specs/http R47, card W-A): the fold
 * derived context (last ≤4 user/assistant entries, 1000-character tails) is
 * asserted on the injected service's argument; busy folds answer 409
 * SESSION_BUSY and unknown sessions 404, all without touching the log.
 */

function appWith(deps: SuggestRouteDeps): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerSuggestRoutes(app, deps)
  return app
}

function fakeSuggest(answer: string, received: { entries?: unknown; signal?: AbortSignal }[]): SuggestRouteDeps['suggest'] {
  return async (entries, signal) => {
    received.push({ entries, signal })
    return { text: answer, modelId: 'm-q' }
  }
}

/** A timeline with 2 activities, 2 messages and 4 user entries (the oldest user + message overflow the ≤4 window). */
function richState(): ReturnType<typeof sessionState> {
  return sessionState({
    timeline: [
      { kind: 'user', turnId: 't_1', text: 'u1', ts: T0 },
      { kind: 'message', messageId: 'm_1', ts: T0 },
      { kind: 'activity', callId: 'c_1', ts: T0 },
      { kind: 'user', turnId: 't_2', text: 'u2', ts: T0 },
      { kind: 'message', messageId: 'm_2', ts: T0 },
      { kind: 'activity', callId: 'c_2', ts: T0 },
      { kind: 'user', turnId: 't_3', text: 'u3', ts: T0 },
      { kind: 'user', turnId: 't_4', text: 'u4', ts: T0 },
    ],
    parts: [
      { messageId: 'm_1', part: 'text', text: 'first answer', done: true, startedAt: T0, endedAt: T0, durationMs: 0 },
      { messageId: 'm_1', part: 'reasoning', text: 'thinking', done: true, startedAt: T0, endedAt: T0, durationMs: 0 },
      { messageId: 'm_2', part: 'text', text: 'second answer line 1', done: true, startedAt: T0, endedAt: T0, durationMs: 0 },
      { messageId: 'm_2', part: 'text', text: 'line 2', done: true, startedAt: T0, endedAt: T0, durationMs: 0 },
    ],
  })
}

describe('suggestEntries (specs/http R47 fold derivation)', () => {
  it('takes the last ≤4 user/message entries in chronological order, activities and older entries dropped', () => {
    const entries = suggestEntries(richState())
    expect(entries).toEqual([
      { role: 'user', text: 'u2' },
      // The message's text parts join with newlines; the reasoning part stays out.
      { role: 'assistant', text: 'second answer line 1\nline 2' },
      { role: 'user', text: 'u3' },
      { role: 'user', text: 'u4' },
    ])
  })

  it('cuts every kept entry text to its final 1000 characters (R47 tails)', () => {
    const state = sessionState({
      timeline: [
        { kind: 'user', turnId: 't_1', text: 'HEAD'.padEnd(1005, 'x'), ts: T0 },
        { kind: 'message', messageId: 'm_1', ts: T0 },
      ],
      parts: [
        {
          messageId: 'm_1',
          part: 'text',
          text: `HEAD${'y'.repeat(1200)}`,
          done: true,
          startedAt: T0,
          endedAt: T0,
          durationMs: 0,
        },
      ],
    })
    const entries = suggestEntries(state)
    expect(entries).toEqual([
      { role: 'user', text: 'x'.repeat(1000) },
      { role: 'assistant', text: 'y'.repeat(1000) },
    ])
  })
})

describe('POST /api/v1/sessions/:id/suggest', () => {
  it('answers 200 {text, modelId} and passes the derived entries to the service', async () => {
    const received: { entries?: unknown; signal?: AbortSignal }[] = []
    const sessions = new FakeSessionService()
    sessions.seed(richState())
    const app = appWith({ sessions, suggest: fakeSuggest('再帮我优化一下性能', received) })
    const response = await app.inject({ method: 'POST', url: '/api/v1/sessions/s_1/suggest' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ text: '再帮我优化一下性能', modelId: 'm-q' })
    expect(received).toHaveLength(1)
    expect(received[0]!.entries).toEqual([
      { role: 'user', text: 'u2' },
      { role: 'assistant', text: 'second answer line 1\nline 2' },
      { role: 'user', text: 'u3' },
      { role: 'user', text: 'u4' },
    ])
  })

  it('answers 409 SESSION_BUSY for a running fold and 404 for an unknown session', async () => {
    const calls: { entries?: unknown; signal?: AbortSignal }[] = []
    const sessions = new FakeSessionService()
    sessions.seed(sessionState({ status: 'awaiting-approval' }))
    const busy = sessions.get('s_1')
    busy.status = 'running'
    const app = appWith({ sessions, suggest: fakeSuggest('nope', calls) })
    const running = await app.inject({ method: 'POST', url: '/api/v1/sessions/s_1/suggest' })
    expect(running.statusCode).toBe(409)
    expect(running.json().error.code).toBe('SESSION_BUSY')
    const unknown = await app.inject({ method: 'POST', url: '/api/v1/sessions/s_missing/suggest' })
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json().error.code).toBe('SESSION_NOT_FOUND')
    expect(calls).toEqual([])
  })

  it('is registered when the composition root passes the seam (real-app regression)', async () => {
    const sessions = new FakeSessionService()
    sessions.seed(sessionState())
    const app = createApp({
      token: 't0k3n',
      replay: async () => [],
      subscribe: () => () => {},
      suggest: { sessions, suggest: async () => ({ text: '接着说说部署', modelId: 'm-q' }) },
    })
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions/s_1/suggest',
      headers: { authorization: 'Bearer t0k3n' },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ text: '接着说说部署', modelId: 'm-q' })
  })
})
