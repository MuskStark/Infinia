import { describe, expect, it } from 'vitest'

import { summarizeBreakdown, summarize } from './summarize.js'
import { indexCosts, withBreakdownCosts, withSummaryCosts, type PriceOf } from './cost.js'
import type { SessionProgress } from './fold-types.js'
import { UsageService } from './service.js'
import { FakeStorePort, type SessionEventInput } from '@infinia/v2-protocol'

/**
 * Usage costing (〔2026-12-26 补〕S-15 R52, example E60): current prices
 * laid over the folded buckets at read time.
 */

function at(ts: string, sessionId: string, part: Omit<SessionEventInput, 'ts' | 'sessionId'>): SessionEventInput {
  return { ...part, ts, sessionId } as SessionEventInput
}

function pin(sessionId: string, model: string, ts: string): SessionEventInput {
  return at(ts, sessionId, { turnId: null, type: 'session.updated', payload: { sessionId, patch: { model } } })
}

/** A completed turn spending `inputTokens`/`outputTokens` (one model round). */
function turn(turnId: string, ts: string, sessionId: string, inputTokens: number, outputTokens: number): SessionEventInput[] {
  return [
    at(ts, sessionId, { turnId, type: 'turn.started', payload: { turnId } }),
    at(ts, sessionId, { turnId, type: 'usage.updated', payload: { inputTokens, outputTokens, contextWindow: 32768 } }),
    at(ts, sessionId, { turnId, type: 'turn.completed', payload: { turnId, usage: { inputTokens, outputTokens } } }),
  ]
}

const D1 = '2026-12-01T08:00:00.000Z'
const D2 = '2026-12-02T08:00:00.000Z'

const PRICE_OF: PriceOf = (modelId) => {
  if (modelId === 'm-a') return { kind: 'priced', pricing: { input: 2, output: 8 }, currency: 'CNY' }
  if (modelId === 'm-s') return { kind: 'zero' }
  return { kind: 'unpriced' }
}

const NOTHING: PriceOf = () => ({ kind: 'unpriced' })

async function fold(frames: SessionEventInput[]): Promise<Record<string, SessionProgress>> {
  const store = new FakeStorePort()
  for (const frame of frames) await store.append(frame.sessionId, frame)
  const service = new UsageService({ store })
  await service.summary({})
  return progressOf(service)
}

/** The service's folded position map (the private `advance` seam, read once). */
async function progressOf(service: UsageService): Promise<Record<string, SessionProgress>> {
  const cache = await (service as unknown as { advance(): Promise<{ sessions: Record<string, SessionProgress> }> }).advance()
  return cache.sessions
}

/** E60's window: two days, four models, every classification present. */
const LOG_A: SessionEventInput[] = [
  pin('s_a', 'm-a', D1),
  ...turn('t_1', D1, 's_a', 1_000_000, 200_000),
  ...turn('t_2', D1, 's_a', 500_000, 50_000),
  ...turn('t_3', D2, 's_a', 300_000, 0),
]
const LOG_S: SessionEventInput[] = [pin('s_s', 'm-s', D1), ...turn('t_4', D1, 's_s', 900_000, 100_000)]
const LOG_C: SessionEventInput[] = [pin('s_c', 'm-c', D2), ...turn('t_5', D2, 's_c', 500_000, 100_000)]
const LOG_D: SessionEventInput[] = [...turn('t_6', D2, 's_d', 1_000, 200)]

describe('usage costing (S-15 R52, E60)', () => {
  it('prices model rows, day rows, the window and the sessions by classification', async () => {
    const sessions = await fold([...LOG_A, ...LOG_S, ...LOG_C, ...LOG_D])
    const index = indexCosts(sessions, undefined, undefined, PRICE_OF)
    const summary = withSummaryCosts(summarize(sessions, undefined, undefined), index, PRICE_OF)
    const breakdown = withBreakdownCosts(summarizeBreakdown(sessions, undefined, undefined), index, PRICE_OF)

    const day = (date: string) => summary.days.find((row) => row.date === date)
    expect(day('2026-12-01')).toMatchObject({
      costs: [{ amount: 5, currency: 'CNY' }],
      unpriced: { inputTokens: 0, outputTokens: 0, requests: 0 },
    })
    expect(day('2026-12-02')).toMatchObject({
      costs: [{ amount: 0.6, currency: 'CNY' }],
      unpriced: { inputTokens: 501_000, outputTokens: 100_200, requests: 2 },
    })
    expect(summary.costs).toEqual([{ amount: 5.6, currency: 'CNY' }])
    expect(summary.unpriced).toEqual({ inputTokens: 501_000, outputTokens: 100_200, requests: 2 })
    expect(summary.models.find((row) => row.modelId === 'm-a')?.cost).toEqual({ amount: 5.6, currency: 'CNY' })
    expect(summary.models.find((row) => row.modelId === 'm-s')).not.toHaveProperty('cost')
    expect(summary.models.find((row) => row.modelId === 'm-c')).not.toHaveProperty('cost')
    expect(summary.models.find((row) => row.modelId === 'default')).not.toHaveProperty('cost')

    const modelDay = breakdown.modelDays.find((row) => row.date === '2026-12-02')
    expect(modelDay?.models.find((row) => row.modelId === 'm-a')?.cost).toEqual({ amount: 0.6, currency: 'CNY' })
    const sessionRow = (sessionId: string) => breakdown.sessions.find((row) => row.sessionId === sessionId)
    expect(sessionRow('s_a')).toMatchObject({ costs: [{ amount: 5.6, currency: 'CNY' }], unpriced: { inputTokens: 0, outputTokens: 0, requests: 0 } })
    expect(sessionRow('s_c')).toMatchObject({ unpriced: { inputTokens: 500_000, outputTokens: 100_000, requests: 1 } })
    expect(sessionRow('s_c')).not.toHaveProperty('costs')
    // The session rows add up to the window figure (S-15 R52 聚合).
    const sum = breakdown.sessions.reduce((total, row) => total + (row.costs?.[0]?.amount ?? 0), 0)
    expect(sum).toBeCloseTo(summary.costs?.[0]?.amount ?? -1, 6)
  })

  it('a window bounds the cost rows like the token rows', async () => {
    const sessions = await fold([...LOG_A, ...LOG_S])
    const index = indexCosts(sessions, '2026-12-02', '2026-12-02', PRICE_OF)
    const summary = withSummaryCosts(summarize(sessions, '2026-12-02', '2026-12-02'), index, PRICE_OF)
    expect(summary.days.map((row) => row.date)).toEqual(['2026-12-02'])
    expect(summary.costs).toEqual([{ amount: 0.6, currency: 'CNY' }])
  })

  it('reports everything as unpriced when nothing is priced', async () => {
    const sessions = await fold([...LOG_A])
    const index = indexCosts(sessions, undefined, undefined, NOTHING)
    const summary = withSummaryCosts(summarize(sessions, undefined, undefined), index, NOTHING)
    expect(summary).not.toHaveProperty('costs')
    expect(summary.unpriced).toEqual({ inputTokens: 1_800_000, outputTokens: 250_000, requests: 3 })
    expect(summary.days[0]).not.toHaveProperty('costs')
  })

  it('re-prices history when the price changes — the fold is untouched', async () => {
    const sessions = await fold([...LOG_A])
    const before = withSummaryCosts(summarize(sessions, undefined, undefined), indexCosts(sessions, undefined, undefined, PRICE_OF), PRICE_OF)
    const doubled: PriceOf = (modelId) => (modelId === 'm-a' ? { kind: 'priced', pricing: { input: 4, output: 8 }, currency: 'CNY' } : { kind: 'unpriced' })
    const after = withSummaryCosts(summarize(sessions, undefined, undefined), indexCosts(sessions, undefined, undefined, doubled), doubled)
    expect(before.costs).toEqual([{ amount: 5.6, currency: 'CNY' }])
    expect(after.costs).toEqual([{ amount: 9.2, currency: 'CNY' }])
  })

  it('keeps currencies apart, sorted, with no cross-currency total', async () => {
    const usd: PriceOf = (modelId) => (modelId === 'm-a' ? { kind: 'priced', pricing: { input: 1, output: 1 }, currency: 'USD' } : { kind: 'unpriced' })
    const sessions = await fold([...LOG_A, ...LOG_S])
    // m-s maps to CNY through a second source: fold both under one lookup.
    const mixed: PriceOf = (modelId) => (modelId === 'm-s' ? { kind: 'priced', pricing: { input: 1, output: 1 }, currency: 'CNY' } : usd(modelId))
    const summary = withSummaryCosts(summarize(sessions, undefined, undefined), indexCosts(sessions, undefined, undefined, mixed), mixed)
    expect(summary.costs).toEqual([
      { amount: 1, currency: 'CNY' },
      { amount: 2.05, currency: 'USD' },
    ])
  })
})
