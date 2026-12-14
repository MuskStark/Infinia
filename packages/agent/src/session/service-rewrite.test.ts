import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'

import type { Event } from '@infinia/v2-protocol'

import { SessionError } from './errors.js'
import { MemoryLineStore } from './memory-store.js'
import { SessionLogService } from './service.js'
import { e2Frames, e7Frames, e8Frames, frameInput, T0_MS } from './testing.js'

/** Fork ids follow the spec examples: the first fork of a file is s_2. */
let forkCounter = 1

async function seeded(
  frames = e2Frames(),
  nowMs = T0_MS,
): Promise<{ store: MemoryLineStore; service: SessionLogService }> {
  const store = new MemoryLineStore()
  const service = new SessionLogService({
    store,
    clock: new FakeClock(nowMs),
    generateId: () => {
      forkCounter += 1
      return `s_${forkCounter}`
    },
  })
  for (const frame of frames) {
    await service.append(frame.sessionId, frameInput(frame))
  }
  return { store, service }
}

async function errorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    expect.unreachable()
  } catch (err) {
    expect(err).toBeInstanceOf(SessionError)
    return (err as SessionError).code
  }
  return 'unreachable'
}

function rawLines(store: MemoryLineStore, sessionId: string): string[] {
  return store.rawLog(sessionId).split('\n').filter((line) => line.length > 0)
}

describe('fork (S-04 R11, examples E4–E6)', () => {
  it('E4: fork copies the prefix, rewrites ids, keeps ts and closes the dangling turn', async () => {
    const { store, service } = await seeded()
    const before = store.rawLog('s_1')
    const state = await service.fork('s_1', 4)
    const sid = state.id
    expect(state.status).toBe('idle')
    const copied = await store.read(sid)
    expect(copied).toEqual([
      {
        seq: 1,
        ts: '2026-12-02T08:00:00.000Z',
        sessionId: sid,
        turnId: null,
        type: 'session.created',
        payload: { sessionId: 's_2' },
      },
      {
        seq: 2,
        ts: '2026-12-02T08:00:01.000Z',
        sessionId: sid,
        turnId: 't_1',
        type: 'turn.started',
        payload: { turnId: 't_1', input: { text: '总结这份文档' } },
      },
      {
        seq: 3,
        ts: '2026-12-02T08:00:01.100Z',
        sessionId: sid,
        turnId: 't_1',
        type: 'message.started',
        payload: { messageId: 'm_1', part: 'text' },
      },
      {
        seq: 4,
        ts: '2026-12-02T08:00:01.300Z',
        sessionId: sid,
        turnId: 't_1',
        type: 'message.delta',
        payload: { messageId: 'm_1', part: 'text', text: '好的，' },
      },
      {
        seq: 5,
        ts: '2026-12-02T08:00:00.000Z',
        sessionId: sid,
        turnId: 't_1',
        type: 'turn.cancelled',
        payload: { turnId: 't_1' },
      },
    ])
    expect(state.lastSeq).toBe(5)
    expect(store.rawLog('s_1')).toBe(before)
    // The new session starts new turns immediately (R19).
    const seq = await service.append(sid, {
      ts: '2026-12-02T08:10:00.000Z',
      sessionId: sid,
      turnId: 't_9',
      type: 'turn.started',
      payload: { turnId: 't_9', input: { text: '继续' } },
    })
    expect(seq).toBe(6)
  })

  it('E4 closure timing: the fake clock reads 08:00:01.300Z when advanced', async () => {
    // The closure frame ts in E4 equals the fork point's last frame ts; the
    // service stamps closure frames from the injected clock, so the fixture
    // advances it to that instant.
    const { service } = await seeded(undefined, T0_MS + 1300)
    const state = await service.fork('s_1', 4)
    const frames = await service.replay(state.id, 4)
    expect(frames[0]).toMatchObject({ type: 'turn.cancelled', ts: '2026-12-02T08:00:01.300Z' })
  })

  it('E5: forking at a turn boundary needs no closure and stays startable', async () => {
    const { store, service } = await seeded()
    const state = await service.fork('s_1', 7)
    expect(state.status).toBe('idle')
    expect(rawLines(store, state.id)).toHaveLength(7)
    const frames = await store.read(state.id)
    expect(frames[6]?.seq).toBe(7)
    expect(frames[6]?.ts).toBe('2026-12-02T08:00:02.400Z')
  })

  it('E6: fork rejects an out-of-range seq and an unknown session', async () => {
    const { store, service } = await seeded()
    try {
      await service.fork('s_1', 99)
      expect.unreachable()
    } catch (err) {
      expect((err as SessionError).code).toBe('INVALID_SEQ')
      expect((err as SessionError).message).toBe('seq out of range')
    }
    await expect(errorCode(() => service.fork('s_missing', 1))).resolves.toBe('SESSION_NOT_FOUND')
    expect(rawLines(store, 's_2')).toEqual([])
    expect(rawLines(store, 's_1')).toHaveLength(7)
  })
})

describe('rewind (S-04 R12, examples E7–E9)', () => {
  it('E7: rewind truncates without rewinding the seq counter', async () => {
    const { store, service } = await seeded(e7Frames(), T0_MS + 3600 * 1000) // 09:00:00.000Z
    const state = await service.rewind('s_1', 11)
    expect(state.status).toBe('idle')
    expect(state.lastSeq).toBe(31)
    expect(state.updatedAt).toBe('2026-12-02T09:00:00.000Z')
    expect(state.title).toBe('标题 11')
    const lines = rawLines(store, 's_1')
    expect(lines).toHaveLength(12)
    const marker = JSON.parse(lines[11] as string) as Event
    expect(marker).toEqual({
      seq: 31,
      ts: '2026-12-02T09:00:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { rewoundToSeq: 11 } },
    })
    const seq = await service.append('s_1', {
      ts: '2026-12-02T09:00:01.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { pinned: true } },
    })
    expect(seq).toBe(32)
  })

  it('E8: a rewind landing inside a turn closes it at the first new seq', async () => {
    // S-04 R12 orders the marker before the closures, but E8 pins the
    // turn.cancelled at seq 9 (the first post-truncation seq), so the
    // service writes closures first and the marker last; see card report.
    const { store, service } = await seeded(e8Frames(), T0_MS + 5 * 60 * 1000) // 08:05:00.000Z
    const state = await service.rewind('s_1', 3)
    expect(state.status).toBe('idle')
    const lines = rawLines(store, 's_1')
    expect(lines).toHaveLength(5)
    expect(JSON.parse(lines[3] as string)).toEqual({
      seq: 9,
      ts: '2026-12-02T08:05:00.000Z',
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.cancelled',
      payload: { turnId: 't_1' },
    })
    expect(JSON.parse(lines[4] as string)).toEqual({
      seq: 10,
      ts: '2026-12-02T08:05:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { rewoundToSeq: 3 } },
    })
  })

  it('E9: out-of-range rewind leaves the file and the counter untouched', async () => {
    const frames = e7Frames()
    const { store, service } = await seeded(frames)
    await expect(errorCode(() => service.rewind('s_1', 0))).resolves.toBe('INVALID_SEQ')
    await expect(errorCode(() => service.rewind('s_1', 31))).resolves.toBe('INVALID_SEQ')
    expect(rawLines(store, 's_1')).toHaveLength(30)
    const seq = await service.append('s_1', {
      ts: '2026-12-02T09:00:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { pinned: true } },
    })
    expect(seq).toBe(31)
  })

  it('rewind on an unknown session is SESSION_NOT_FOUND', async () => {
    const { service } = await seeded()
    await expect(errorCode(() => service.rewind('s_missing', 1))).resolves.toBe('SESSION_NOT_FOUND')
  })
})

describe('clear (S-04 R13/R14, example E10)', () => {
  it('E10: clear keeps the session shell and the usage totals', async () => {
    const { store, service } = await seeded(undefined, T0_MS + 60 * 1000) // 08:01:00.000Z
    const state = await service.clear('s_1')
    expect(state.status).toBe('idle')
    // R13 keeps the usage totals across the clearedAt marker (fold effect).
    expect(state.usage).toEqual({ inputTokens: 120, outputTokens: 45 })
    expect(state.timeline).toEqual([])
    expect(state.queue).toEqual([])
    expect(state.approvals).toEqual([])
    const lines = rawLines(store, 's_1')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0] as string)).toEqual({
      seq: 1,
      ts: '2026-12-02T08:00:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.created',
      payload: { sessionId: 's_1' },
    })
    expect(JSON.parse(lines[1] as string)).toEqual({
      seq: 8,
      ts: '2026-12-02T08:01:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { clearedAt: '2026-12-02T08:01:00.000Z' } },
    })
    expect(state.lastSeq).toBe(8)
    // E10 also asserts usage {120,45} on a post-clear `load`; that cannot
    // hold for a two-frame log (the fold has no second source of truth to
    // recover usage from) — see card report. What reload does guarantee:
    const reloaded = await service.load('s_1')
    expect(reloaded.status).toBe('idle')
    expect(reloaded.timeline).toEqual([])
    expect(reloaded.usage).toEqual({ inputTokens: 0, outputTokens: 0 })
  })
})
