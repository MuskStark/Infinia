import { describe, expect, it } from 'vitest'

import { FakeStorePort, type SessionEventInput } from '@infinia/v2-protocol'

import { UsageError, UsageService } from './service.js'

/**
 * The analysis breakdown (〔2026-12-13 补〕S-15 R41b, `GET /usage/breakdown`):
 * the same fold as the summary, split by day × model and by session.
 */

function at(ts: string, sessionId: string, part: Omit<SessionEventInput, 'ts' | 'sessionId'>): SessionEventInput {
  return { ...part, ts, sessionId } as SessionEventInput
}

const T_DAY1 = '2026-12-01T08:00:00.000Z'
const T_DAY2 = '2026-12-03T08:00:00.000Z'

/** A completed turn spending `inputTokens`/`outputTokens`. */
function turn(turnId: string, ts: string, sessionId: string, inputTokens: number, outputTokens: number): SessionEventInput[] {
  return [
    at(ts, sessionId, { turnId, type: 'turn.started', payload: { turnId } }),
    at(ts, sessionId, {
      turnId,
      type: 'turn.completed',
      payload: { turnId, usage: { inputTokens, outputTokens } },
    }),
  ]
}

function modelPatch(sessionId: string, model: string): SessionEventInput {
  return at(T_DAY1, sessionId, { turnId: null, type: 'session.updated', payload: { sessionId, patch: { model } } })
}

describe('UsageService.breakdown (S-15 R41b)', () => {
  it('splits every day by model and lists the sessions by their own spend', async () => {
    const store = new FakeStorePort()
    await store.append('s_a', modelPatch('s_a', 'm-alpha'))
    for (const frame of turn('t_1', T_DAY1, 's_a', 300, 30)) await store.append('s_a', frame)
    for (const frame of turn('t_2', T_DAY2, 's_a', 100, 10)) await store.append('s_a', frame)
    await store.append('s_b', modelPatch('s_b', 'm-beta'))
    for (const frame of turn('t_3', T_DAY1, 's_b', 500, 50)) await store.append('s_b', frame)

    const breakdown = await new UsageService({ store }).breakdown()
    expect(breakdown.modelDays).toEqual([
      {
        date: '2026-12-01',
        // Descending by input tokens inside a day.
        models: [
          { modelId: 'm-beta', inputTokens: 500, outputTokens: 50, requests: 0 },
          { modelId: 'm-alpha', inputTokens: 300, outputTokens: 30, requests: 0 },
        ],
      },
      { date: '2026-12-03', models: [{ modelId: 'm-alpha', inputTokens: 100, outputTokens: 10, requests: 0 }] },
    ])
    // Descending by total tokens.
    expect(breakdown.sessions).toEqual([
      { sessionId: 's_b', inputTokens: 500, outputTokens: 50, turns: 1, requests: 0 },
      { sessionId: 's_a', inputTokens: 400, outputTokens: 40, turns: 2, requests: 0 },
    ])
  })

  it('honours the window and leaves out sessions that spent nothing', async () => {
    const store = new FakeStorePort()
    await store.append('s_a', modelPatch('s_a', 'm-alpha'))
    for (const frame of turn('t_1', T_DAY1, 's_a', 300, 30)) await store.append('s_a', frame)
    for (const frame of turn('t_2', T_DAY2, 's_a', 100, 10)) await store.append('s_a', frame)
    // A session with no spend at all.
    await store.append('s_empty', at(T_DAY1, 's_empty', { turnId: null, type: 'session.created', payload: { sessionId: 's_empty' } }))

    const service = new UsageService({ store })
    const windowed = await service.breakdown({ from: '2026-12-02', to: '2026-12-31' })
    expect(windowed.modelDays.map((day) => day.date)).toEqual(['2026-12-03'])
    expect(windowed.sessions).toEqual([{ sessionId: 's_a', inputTokens: 100, outputTokens: 10, turns: 1, requests: 0 }])
  })

  it('rejects an inverted window like the summary', async () => {
    const service = new UsageService({ store: new FakeStorePort() })
    await expect(service.breakdown({ from: '2026-12-05', to: '2026-12-01' })).rejects.toBeInstanceOf(UsageError)
    expect(await service.breakdown()).toEqual({ modelDays: [], sessions: [] })
  })
})
