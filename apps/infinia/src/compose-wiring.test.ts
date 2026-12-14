import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MODEL_CATALOG } from '@infinia/v2-adapters'
import { afterAll, describe, expect, it } from 'vitest'

import { createNoModelChatPort } from './compose/chat.js'
import { compose } from './compose.js'

/**
 * Wiring smoke test (wiring card): the composed app must create sessions in
 * the SQLite-backed log, fail turns with a structured error while no model
 * provider is configured, fan published events out to bus subscribers, and
 * replay a session's log history behind `Last-Event-ID`. No network access.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-wiring-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function composeSmoke(env: Record<string, string>) {
  return compose({
    env: { INFINIA_TOKEN: 't0k3n', ...env },
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
  })
}

interface SseFrame {
  id: string
  event: string
}

function parseSseFrames(payload: string): SseFrame[] {
  const frames: SseFrame[] = []
  for (const chunk of payload.split('\n\n')) {
    let id = ''
    let event = ''
    for (const line of chunk.split('\n')) {
      if (line.startsWith('id: ')) id = line.slice(4)
      else if (line.startsWith('event: ')) event = line.slice(7)
    }
    if (id !== '' || event !== '') frames.push({ id, event })
  }
  return frames
}

describe('compose — wired agent stack', () => {
  it('carries the model catalog inside the built adapters artifact', () => {
    expect(MODEL_CATALOG.length).toBeGreaterThan(0)
    expect(MODEL_CATALOG.some((limits) => limits.id === 'gpt-4o')).toBe(true)
  })

  it('creates a session in the log and fails an unconfigured turn with a structured error', async () => {
    const composed = composeSmoke({})
    try {
      const state = await composed.sessions.createSession()
      expect(state.id).not.toBe('')
      expect(state.status).toBe('idle')

      let code: unknown
      try {
        await composed.sessions.startTurn(state.id, { text: 'hi' })
        expect.unreachable()
      } catch (error) {
        code = (error as { code?: unknown }).code
      }
      expect(code).toBe('UNPROCESSABLE_NO_MODEL')
    } finally {
      composed.close()
    }
  })

  it('fans published session events out to bus subscribers', async () => {
    const composed = composeSmoke({})
    try {
      const received: Array<{ seq: number; type: string }> = []
      composed.bus.subscribe((event) => {
        received.push({ seq: event.seq, type: event.type })
      })
      const state = await composed.sessions.createSession()
      // Card R7.2 (S-07 R31): the builtin excel server is ALWAYS declared, so
      // its `mcp.server.updated` lifecycle frames ride the bus as global
      // frames; the session event fans out among them.
      const sessionFrames = received.filter((frame) => frame.type === 'session.created')
      expect(sessionFrames).toEqual([{ seq: 1, type: 'session.created' }])
      expect(sessionFrames[0]?.seq).toBe(state.lastSeq)
    } finally {
      composed.close()
    }
  })

  it('replays the session log behind Last-Event-ID on the SSE channel', async () => {
    const composed = composeSmoke({})
    try {
      const state = await composed.sessions.createSession()
      const controller = new AbortController()
      const pending = composed.app.inject({
        method: 'GET',
        url: `/api/v1/events?sessionId=${state.id}`,
        headers: { authorization: `Bearer ${composed.token}`, 'last-event-id': '0' },
        signal: controller.signal,
      })
      for (let i = 0; i < 8; i += 1) await Promise.resolve()
      await new Promise((resolve) => setImmediate(resolve))
      controller.abort()
      const res = await pending
      expect(res.statusCode).toBe(200)
      const frames = parseSseFrames(res.payload)
      expect(frames).toEqual([{ id: '1', event: 'session.created' }])
    } finally {
      composed.close()
    }
  })

  it('replays an unknown session as empty history instead of an error', async () => {
    const composed = composeSmoke({})
    try {
      const controller = new AbortController()
      const pending = composed.app.inject({
        method: 'GET',
        url: '/api/v1/events?sessionId=s_nope',
        headers: { authorization: `Bearer ${composed.token}`, 'last-event-id': '5' },
        signal: controller.signal,
      })
      for (let i = 0; i < 8; i += 1) await Promise.resolve()
      await new Promise((resolve) => setImmediate(resolve))
      controller.abort()
      const res = await pending
      expect(res.statusCode).toBe(200)
      expect(parseSseFrames(res.payload)).toEqual([])
    } finally {
      composed.close()
    }
  })
})

describe('compose — temporary provider environment', () => {
  it('rejects an unknown INFINIA_PROVIDER_TYPE', () => {
    expect(() => composeSmoke({ INFINIA_PROVIDER_TYPE: 'vendor-x' })).toThrow(
      /INFINIA_PROVIDER_TYPE/,
    )
  })

  it('requires INFINIA_API_KEY and INFINIA_MODEL when a type is set', () => {
    expect(() => composeSmoke({ INFINIA_PROVIDER_TYPE: 'anthropic' })).toThrow(/INFINIA_API_KEY/)
    expect(() =>
      composeSmoke({ INFINIA_PROVIDER_TYPE: 'anthropic', INFINIA_API_KEY: 'k' }),
    ).toThrow(/INFINIA_MODEL/)
  })

  it('the unconfigured placeholder port refuses streams with UNPROCESSABLE_NO_MODEL', () => {
    const port = createNoModelChatPort()
    try {
      port.stream({ messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }, new AbortController().signal)
      expect.unreachable()
    } catch (error) {
      expect((error as { code?: unknown }).code).toBe('UNPROCESSABLE_NO_MODEL')
    }
  })
})
