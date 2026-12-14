import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'

/**
 * Usage-service wiring (收尾卡 item 1): the composition root constructs the
 * agent's `UsageService` over the shared SQLite store and registers the
 * `GET /api/v1/usage` route (S-15 路由表「系统」,〔2026-12-03 补〕). The fold
 * is exercised end to end through the composed frame pipeline — no model.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-usage-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function tsNow(): string {
  return new Date().toISOString()
}

describe('compose — usage route', () => {
  it('aggregates folded turn usage through GET /api/v1/usage', async () => {
    const composed = compose({
      env: { INFINIA_TOKEN: 't0k3n' },
      dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    })
    try {
      const state = await composed.sessions.createSession()
      const ts = tsNow()
      await composed.appendSessionEvent({
        ts,
        sessionId: state.id,
        turnId: 't_1',
        type: 'turn.started',
        payload: { turnId: 't_1' },
      })
      await composed.appendSessionEvent({
        ts,
        sessionId: state.id,
        turnId: null,
        type: 'usage.updated',
        payload: { inputTokens: 100, outputTokens: 10, contextWindow: 8192 },
      })
      await composed.appendSessionEvent({
        ts,
        sessionId: state.id,
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 120, outputTokens: 30 } },
      })

      const res = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/usage',
        headers: { authorization: `Bearer ${composed.token}` },
      })
      expect(res.statusCode).toBe(200)
      const body = res.json() as {
        days: Array<{ date: string; inputTokens: number; outputTokens: number; turns: number; requests: number }>
        models: Array<{ modelId: string; inputTokens: number; outputTokens: number; requests: number }>
        runs: { inputTokens: number; outputTokens: number; requests: number }
      }
      expect(body.days).toEqual([
        { date: ts.slice(0, 10), inputTokens: 120, outputTokens: 30, turns: 1, requests: 1 },
      ])
      expect(body.models).toEqual([{ modelId: 'default', inputTokens: 120, outputTokens: 30, requests: 1 }])
      expect(body.runs).toEqual({ inputTokens: 0, outputTokens: 0, requests: 0 })
    } finally {
      composed.close()
    }
  })

  it('answers 400 INVALID_QUERY for a malformed window bound', async () => {
    const composed = compose({
      env: { INFINIA_TOKEN: 't0k3n' },
      dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    })
    try {
      const res = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/usage?from=not-a-date',
        headers: { authorization: `Bearer ${composed.token}` },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('INVALID_QUERY')
    } finally {
      composed.close()
    }
  })
})
