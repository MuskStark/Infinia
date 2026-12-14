import { describe, expect, it } from 'vitest'

import { FakeStorePort, type SessionEventInput } from '@infinia/v2-protocol'

import { USAGE_CACHE_KEY, UsageError, UsageService } from './service.js'

/**
 * Usage aggregation semantics (S-15 「系统」GET /usage row, R41 in
 * specs/http/RULES.md): completed turns via `turn.completed` usage, ended
 * turns via the cumulative `usage.updated` delta, UTC-day buckets, model
 * attribution from `session.updated` patches, incremental cache resumption
 * and the scan budget.
 */

/** Stamps one frame part with the session id and the UTC timestamp. */
function at(
  ts: string,
  sessionId: string,
  part: Omit<SessionEventInput, 'ts' | 'sessionId'>,
): SessionEventInput {
  return { ...part, ts, sessionId } as SessionEventInput
}

/** Appends the frames in order; the store assigns the monotonic seqs. */
async function seed(store: FakeStorePort, sessionId: string, frames: SessionEventInput[]): Promise<void> {
  for (const frame of frames) await store.append(sessionId, frame)
}

const T_08 = '2026-12-01T08:00:00.000Z'
const T_09 = '2026-12-01T09:30:00.000Z'
const T_NEXT_DAY = '2026-12-02T00:05:00.000Z'

/** The `usage.updated` payload: cumulative session totals plus the window. */
function usageUpdate(inputTokens: number, outputTokens: number): {
  inputTokens: number
  outputTokens: number
  contextWindow: number
} {
  return { inputTokens, outputTokens, contextWindow: 128000 }
}

describe('UsageService', () => {
  it('folds a completed turn into its UTC day under the default model bucket', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: null, type: 'session.created', payload: { sessionId: 's_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(100, 20) }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 210, outputTokens: 45 } },
      }),
    ])
    const summary = await new UsageService({ store }).summary()
    expect(summary).toEqual({
      days: [{ date: '2026-12-01', inputTokens: 210, outputTokens: 45, turns: 1, requests: 1 }],
      models: [{ modelId: 'default', inputTokens: 210, outputTokens: 45, requests: 1 }],
      runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
    })
  })

  it('attributes usage to the last session.updated model patch', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', {
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: 's_1', patch: { model: 'm-alpha' } },
      }),
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(10, 5) }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 5 } },
      }),
      at(T_08, 's_1', {
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: 's_1', patch: { model: null } },
      }),
      at(T_08, 's_1', { turnId: 't_2', type: 'turn.started', payload: { turnId: 't_2' } }),
      at(T_08, 's_1', { turnId: 't_2', type: 'usage.updated', payload: usageUpdate(17, 8) }),
      at(T_08, 's_1', {
        turnId: 't_2',
        type: 'turn.completed',
        payload: { turnId: 't_2', usage: { inputTokens: 7, outputTokens: 3 } },
      }),
    ])
    const summary = await new UsageService({ store }).summary()
    expect(summary.models).toEqual([
      { modelId: 'm-alpha', inputTokens: 10, outputTokens: 5, requests: 1 },
      { modelId: 'default', inputTokens: 7, outputTokens: 3, requests: 1 },
    ])
  })

  it('counts a failed turn by the usage.updated delta of its rounds', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(100, 20) }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 100, outputTokens: 20 } },
      }),
      at(T_08, 's_1', { turnId: 't_2', type: 'turn.started', payload: { turnId: 't_2' } }),
      at(T_08, 's_1', { turnId: 't_2', type: 'usage.updated', payload: usageUpdate(150, 30) }),
      at(T_08, 's_1', {
        turnId: 't_2',
        type: 'turn.failed',
        payload: { turnId: 't_2', error: { code: 'UPSTREAM_ERROR', message: 'x' } },
      }),
    ])
    const summary = await new UsageService({ store }).summary()
    // t_1 via turn.completed; t_2 via the 50/10 cumulative delta. `turns`
    // counts completed turns only.
    expect(summary.days).toEqual([{ date: '2026-12-01', inputTokens: 150, outputTokens: 30, turns: 1, requests: 2 }])
  })

  it('filters the window by inclusive UTC day bounds and sorts the rows', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(10, 1) }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 1 } },
      }),
      at(T_NEXT_DAY, 's_1', { turnId: 't_2', type: 'turn.started', payload: { turnId: 't_2' } }),
      at(T_NEXT_DAY, 's_1', { turnId: 't_2', type: 'usage.updated', payload: usageUpdate(20, 2) }),
      at(T_NEXT_DAY, 's_1', {
        turnId: 't_2',
        type: 'turn.completed',
        payload: { turnId: 't_2', usage: { inputTokens: 20, outputTokens: 2 } },
      }),
    ])
    const service = new UsageService({ store })
    expect(await service.summary({ from: '2026-12-02', to: '2026-12-02' })).toEqual({
      days: [{ date: '2026-12-02', inputTokens: 20, outputTokens: 2, turns: 1, requests: 1 }],
      models: [{ modelId: 'default', inputTokens: 20, outputTokens: 2, requests: 1 }],
      runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
    })
    const all = await service.summary()
    expect(all.days.map((day) => day.date)).toEqual(['2026-12-01', '2026-12-02'])
  })

  it('resumes incrementally: a fresh service on the same store continues from the cache', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(10, 1) }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 1 } },
      }),
    ])
    const first = new UsageService({ store })
    expect((await first.summary()).days).toHaveLength(1)
    expect(await store.get(USAGE_CACHE_KEY)).not.toBeNull()
    await seed(store, 's_1', [
      at(T_09, 's_1', {
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: 's_1', patch: { model: 'm-beta' } },
      }),
      at(T_09, 's_1', { turnId: 't_2', type: 'turn.started', payload: { turnId: 't_2' } }),
      at(T_09, 's_1', { turnId: 't_2', type: 'usage.updated', payload: usageUpdate(40, 7) }),
      at(T_09, 's_1', {
        turnId: 't_2',
        type: 'turn.completed',
        payload: { turnId: 't_2', usage: { inputTokens: 30, outputTokens: 6 } },
      }),
    ])
    // A brand-new instance (server restart) must not rescan from zero.
    const second = new UsageService({ store })
    expect(await second.summary()).toEqual({
      days: [{ date: '2026-12-01', inputTokens: 40, outputTokens: 7, turns: 2, requests: 2 }],
      models: [
        { modelId: 'm-beta', inputTokens: 30, outputTokens: 6, requests: 1 },
        { modelId: 'default', inputTokens: 10, outputTokens: 1, requests: 1 },
      ],
      runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
    })
  })

  it('keeps rewound spend but drops deleted sessions', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 1 } },
      }),
    ])
    const service = new UsageService({ store })
    await service.summary()
    // Rewind truncates the frames but the seq counter stays (S-04 R4); the
    // tokens were still spent upstream, so the cached fold keeps them.
    await store.truncate('s_1', 1)
    expect((await service.summary()).days).toHaveLength(1)
    await store.deleteSession('s_1')
    expect(await service.summary()).toEqual({ days: [], models: [], runs: { inputTokens: 0, outputTokens: 0, requests: 0 } })
  })

  it('stops at the scan budget and converges on the next call', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(10, 1) }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 1 } },
      }),
    ])
    await seed(store, 's_2', [
      at(T_09, 's_2', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_09, 's_2', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(20, 2) }),
      at(T_09, 's_2', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 20, outputTokens: 2 } },
      }),
    ])
    const service = new UsageService({ store, maxFramesPerSummary: 2 })
    // Budget covers s_1 only; s_2 is left for the next call. Same-model
    // buckets merge across sessions in the projection.
    expect((await service.summary()).models).toEqual([{ modelId: 'default', inputTokens: 10, outputTokens: 1, requests: 1 }])
    expect(await service.summary()).toEqual({
      days: [{ date: '2026-12-01', inputTokens: 30, outputTokens: 3, turns: 2, requests: 2 }],
      models: [{ modelId: 'default', inputTokens: 30, outputTokens: 3, requests: 2 }],
      runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
    })
  })

  it('rejects malformed or inverted window bounds with INVALID_QUERY', async () => {
    const service = new UsageService({ store: new FakeStorePort() })
    await expect(service.summary({ from: '2026/12/01' })).rejects.toMatchObject({
      code: 'INVALID_QUERY',
      path: 'from',
    })
    await expect(service.summary({ from: '2026-12-02', to: '2026-12-01' })).rejects.toBeInstanceOf(UsageError)
    await expect(service.summary({ to: 'soon' })).rejects.toMatchObject({ path: 'to' })
  })

  // --- 〔2026-12-13 补〕run usage, request counters and the recent-event ring --

  it('folds run.usage frames into the day and model buckets and the runs totals', async () => {
    const store = new FakeStorePort()
    await seed(store, 'r_1', [
      at(T_08, 'r_1', { turnId: null, type: 'run.usage', payload: { runId: 'r_1', inputTokens: 500, outputTokens: 90, modelId: 'm-alpha' } }),
      at(T_09, 'r_1', { turnId: null, type: 'run.usage', payload: { runId: 'r_1', inputTokens: 10, outputTokens: 2 } }),
    ])
    const summary = await new UsageService({ store }).summary()
    expect(summary.days).toEqual([
      { date: '2026-12-01', inputTokens: 510, outputTokens: 92, turns: 0, requests: 2 },
    ])
    expect(summary.models).toEqual([
      { modelId: 'm-alpha', inputTokens: 500, outputTokens: 90, requests: 1 },
      { modelId: 'default', inputTokens: 10, outputTokens: 2, requests: 1 },
    ])
    expect(summary.runs).toEqual({ inputTokens: 510, outputTokens: 92, requests: 2 })
  })

  it('counts a model request per round: a two-round completed turn counts 2 requests but 1 turn', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(100, 20) }),
      at(T_09, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(150, 30) }),
      at(T_09, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 150, outputTokens: 30 } },
      }),
    ])
    const summary = await new UsageService({ store }).summary()
    expect(summary.days).toEqual([{ date: '2026-12-01', inputTokens: 150, outputTokens: 30, turns: 1, requests: 2 }])
    expect(summary.runs).toEqual({ inputTokens: 0, outputTokens: 0, requests: 0 })
  })

  it('skips a run-attributed child session (origin:"run" marker) — its spend lives in the run frames', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_child', [
      at(T_08, 's_child', {
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: 's_child', patch: { origin: 'run' } },
      }),
      at(T_08, 's_child', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_child', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(999, 99) }),
      at(T_08, 's_child', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 999, outputTokens: 99 } },
      }),
    ])
    await seed(store, 'r_1', [
      at(T_08, 'r_1', { turnId: null, type: 'run.usage', payload: { runId: 'r_1', inputTokens: 999, outputTokens: 99, modelId: 'm-alpha' } }),
    ])
    const summary = await new UsageService({ store }).summary()
    // The child's frames contribute nothing; the run's frame is the one record.
    expect(summary.days).toEqual([{ date: '2026-12-01', inputTokens: 999, outputTokens: 99, turns: 0, requests: 1 }])
    expect(summary.models).toEqual([{ modelId: 'm-alpha', inputTokens: 999, outputTokens: 99, requests: 1 }])
  })

  it('exposes the recent per-request events for the budget window', async () => {
    const store = new FakeStorePort()
    const service = new UsageService({ store })
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(100, 20) }),
      at(T_09, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(150, 30) }),
      at(T_09, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 150, outputTokens: 30 } },
      }),
    ])
    await seed(store, 'r_1', [
      at(T_NEXT_DAY, 'r_1', { turnId: null, type: 'run.usage', payload: { runId: 'r_1', inputTokens: 7, outputTokens: 3 } }),
    ])
    const events = await service.recentEvents()
    // One event per model request. The session's first-ever round carries no
    // computable cumulative baseline (the fresh fold starts at seq 0), so its
    // ring event counts the request with zero tokens — the day buckets keep
    // the authoritative turn.completed tokens. turn.completed adds no event.
    expect(events).toContainEqual({ atMs: Date.parse(T_08), inputTokens: 0, outputTokens: 0 })
    expect(events).toContainEqual({ atMs: Date.parse(T_09), inputTokens: 50, outputTokens: 10 })
    expect(events).toContainEqual({ atMs: Date.parse(T_NEXT_DAY), inputTokens: 7, outputTokens: 3 })
    expect(events).toHaveLength(3)
  })

  it('drops a deleted session from the recent events as well', async () => {
    const store = new FakeStorePort()
    const service = new UsageService({ store })
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(100, 20) }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 100, outputTokens: 20 } },
      }),
    ])
    expect(await service.recentEvents()).toHaveLength(1)
    await store.deleteSession('s_1')
    expect(await service.recentEvents()).toHaveLength(0)
  })

  it('caps the per-log ring and keeps the newest events', async () => {
    const store = new FakeStorePort()
    const service = new UsageService({ store, recentEventsLimit: 3 })
    const frames: SessionEventInput[] = [at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } })]
    for (let i = 0; i < 5; i++) {
      const ts = `2026-12-01T0${i + 1}:00:00.000Z`
      frames.push(at(ts, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(100 * (i + 1), 0) }))
    }
    await seed(store, 's_1', frames)
    const events = await service.recentEvents()
    expect(events).toHaveLength(3)
    // Cumulative 100..500 → per-round deltas of 100; the oldest two dropped.
    expect(events.map((event) => event.inputTokens)).toEqual([100, 100, 100])
  })

  it('rebuilds everything when the cached fold carries a foreign version', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', { turnId: 't_1', type: 'usage.updated', payload: usageUpdate(10, 1) }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 1 } },
      }),
    ])
    const first = new UsageService({ store })
    await first.summary()
    const cached = await store.get(USAGE_CACHE_KEY)
    expect(cached).not.toBeNull()
    await store.set(USAGE_CACHE_KEY, { ...(cached as Record<string, unknown>), version: 999 })
    const second = new UsageService({ store })
    expect(await second.summary()).toEqual({
      days: [{ date: '2026-12-01', inputTokens: 10, outputTokens: 1, turns: 1, requests: 1 }],
      models: [{ modelId: 'default', inputTokens: 10, outputTokens: 1, requests: 1 }],
      runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
    })
  })

  it('propagates a store failure to both readers (the budget gate fails closed)', async () => {
    const store = new FakeStorePort()
    await seed(store, 's_1', [
      at(T_08, 's_1', { turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } }),
      at(T_08, 's_1', {
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 10, outputTokens: 1 } },
      }),
    ])
    const service = new UsageService({ store })
    await service.summary()
    store.read = async () => {
      throw new Error('store unavailable')
    }
    await expect(service.summary()).rejects.toThrow('store unavailable')
    await expect(service.recentEvents()).rejects.toThrow('store unavailable')
  })
})
