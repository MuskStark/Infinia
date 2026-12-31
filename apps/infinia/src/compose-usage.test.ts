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
        costs?: Array<{ amount: number; currency: string }>
        unpriced: { inputTokens: number; outputTokens: number; requests: number }
      }
      expect(body.days).toEqual([
        // S-15 R52〔2026-12-26 补〕: the composition root wires the price
        // source, so every read carries the unpriced count — this log never
        // pinned a model (the `default` bucket), which no price can cover.
        {
          date: ts.slice(0, 10),
          inputTokens: 120,
          outputTokens: 30,
          turns: 1,
          requests: 1,
          unpriced: { inputTokens: 120, outputTokens: 30, requests: 1 },
        },
      ])
      expect(body.models).toEqual([{ modelId: 'default', inputTokens: 120, outputTokens: 30, requests: 1 }])
      expect(body.runs).toEqual({ inputTokens: 0, outputTokens: 0, requests: 0 })
      expect(body.unpriced).toEqual({ inputTokens: 120, outputTokens: 30, requests: 1 })
      expect(body.costs).toBeUndefined()
    } finally {
      composed.close()
    }
  })

  it('prices the usage of a model with a saved price through the real provider store (S-15 R52, E60)', async () => {
    const composed = compose({
      env: { INFINIA_TOKEN: 't0k3n' },
      dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    })
    try {
      // An api-billed provider in CNY with one priced model and one unpriced.
      await composed.providers.create({
        providerType: 'openai-compatible',
        name: 'Priced',
        apiKey: 'sk-test',
        model: 'm-a',
        billingMode: 'api',
        currency: 'CNY',
        models: { 'm-a': { pricing: { input: 2, output: 8 } } },
      })
      await composed.providers.create({
        providerType: 'openai-compatible',
        name: 'Loose',
        apiKey: 'sk-test',
        model: 'm-c',
        billingMode: 'api',
        currency: 'CNY',
      })
      const spend = async (model: string, inputTokens: number, outputTokens: number): Promise<void> => {
        const state = await composed.sessions.createSession()
        await composed.sessions.update(state.id, { model })
        const ts = tsNow()
        await composed.appendSessionEvent({ ts, sessionId: state.id, turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } })
        await composed.appendSessionEvent({ ts, sessionId: state.id, turnId: 't_1', type: 'turn.completed', payload: { turnId: 't_1', usage: { inputTokens, outputTokens } } })
      }
      await spend('m-a', 1_500_000, 250_000)
      await spend('m-c', 500_000, 100_000)

      const res = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/usage',
        headers: { authorization: `Bearer ${composed.token}` },
      })
      expect(res.statusCode).toBe(200)
      const body = res.json() as {
        costs?: Array<{ amount: number; currency: string }>
        unpriced: { inputTokens: number; outputTokens: number; requests: number }
        models: Array<{ modelId: string; cost?: { amount: number; currency: string } }>
      }
      expect(body.costs).toEqual([{ amount: 5, currency: 'CNY' }])
      expect(body.unpriced).toEqual({ inputTokens: 500_000, outputTokens: 100_000, requests: 0 })
      expect(body.models.find((row) => row.modelId === 'm-a')?.cost).toEqual({ amount: 5, currency: 'CNY' })
      expect(body.models.find((row) => row.modelId === 'm-c')).not.toHaveProperty('cost')

      // 〔2026-12-26 真机验证〕a session that follows the default model lands in
      // the `default` bucket and is priced at the default model's current price.
      const setDefault = await composed.app.inject({
        method: 'PATCH',
        url: '/api/v1/settings',
        headers: { authorization: `Bearer ${composed.token}` },
        payload: { chat: { defaultModelId: 'm-a' } },
      })
      expect(setDefault.statusCode).toBe(200)
      const follower = await composed.sessions.createSession()
      const followTs = tsNow()
      await composed.appendSessionEvent({ ts: followTs, sessionId: follower.id, turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } })
      await composed.appendSessionEvent({ ts: followTs, sessionId: follower.id, turnId: 't_1', type: 'turn.completed', payload: { turnId: 't_1', usage: { inputTokens: 1_000_000, outputTokens: 0 } } })
      const followed = await composed.app.inject({ method: 'GET', url: '/api/v1/usage', headers: { authorization: `Bearer ${composed.token}` } })
      expect(followed.json().costs).toEqual([{ amount: 7, currency: 'CNY' }])
      expect(followed.json().unpriced).toEqual({ inputTokens: 500_000, outputTokens: 100_000, requests: 0 })

      // Re-pricing re-prices history: the fold stores tokens, the read stores nothing.
      await composed.providers.update((await composed.providers.list()).items.find((provider) => provider.name === 'Priced')?.id ?? '', {
        models: { 'm-a': { pricing: { input: 4, output: 8 } } },
      })
      const repriced = await composed.app.inject({
        method: 'GET',
        url: '/api/v1/usage',
        headers: { authorization: `Bearer ${composed.token}` },
      })
      // 8 for the two pinned m-a turns + 4 for the follow-default turn above.
      expect(repriced.json().costs).toEqual([{ amount: 12, currency: 'CNY' }])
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
