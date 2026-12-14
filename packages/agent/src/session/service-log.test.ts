import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import type { Event, StorePort } from '@infinia/v2-protocol'

import { SessionError } from './errors.js'
import { MemoryLineStore } from './memory-store.js'
import { SessionLogService } from './service.js'
import {
  e2Frames,
  e3ApprovalRequested,
  e3ApprovalResolved,
  frameInput,
  T0_MS,
} from './testing.js'

/** Seed a fresh service with `frames` and return store + service. */
async function seeded(
  frames = e2Frames(),
): Promise<{ store: MemoryLineStore; service: SessionLogService }> {
  const store = new MemoryLineStore()
  const service = new SessionLogService({
    store,
    clock: new FakeClock(T0_MS),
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

describe('SessionLogService append/load (S-04 E1–E3)', () => {
  it('E1: the first appended frame is exactly the session.created line', async () => {
    const store = new MemoryLineStore()
    const service = new SessionLogService({ store, clock: new FakeClock(T0_MS) })
    const seq = await service.append('s_1', {
      ts: '2026-12-02T08:00:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.created',
      payload: { sessionId: 's_1' },
    })
    expect(seq).toBe(1)
    const frames = await store.read('s_1')
    expect(frames).toHaveLength(1)
    expect(frames[0]).toEqual({
      seq: 1,
      ts: '2026-12-02T08:00:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.created',
      payload: { sessionId: 's_1' },
    })
    expect(await service.load('s_1')).toMatchObject({ id: 's_1', status: 'idle', lastSeq: 1 })
  })

  it('E2: load folds the seven-frame log into the completed state', async () => {
    const { service } = await seeded()
    const state = await service.load('s_1')
    expect(state.status).toBe('idle')
    expect(state.turnId).toBeNull()
    expect(state.usage).toEqual({ inputTokens: 120, outputTokens: 45 })
    expect(state.lastSeq).toBe(7)
    expect(state.timeline).toEqual([
      { kind: 'user', turnId: 't_1', text: '总结这份文档', ts: '2026-12-02T08:00:01.000Z' },
      { kind: 'message', messageId: 'm_1', ts: '2026-12-02T08:00:01.100Z' },
    ])
  })

  it('E3: approval frames move the status to awaiting-approval and back', async () => {
    const { store, service } = await seeded()
    await service.append('s_1', frameInput(e3ApprovalRequested()))
    expect((await service.load('s_1')).status).toBe('awaiting-approval')
    await service.append('s_1', frameInput(e3ApprovalResolved()))
    const state = await service.load('s_1')
    expect(state.status).toBe('running')
    expect(state.approvals[0]).toMatchObject({ decision: 'allow-once', by: 'user' })
    expect(store.rawLog('s_1').split('\n').filter((line) => line.length > 0)).toHaveLength(9)
  })
})

describe('SessionLogService replay (S-04 E11/R17)', () => {
  it('E11: replay returns the ascending window after afterSeq', async () => {
    const { service } = await seeded()
    expect((await service.replay('s_1', 0)).map((frame) => frame.seq)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect((await service.replay('s_1', 4)).map((frame) => frame.seq)).toEqual([5, 6, 7])
    expect(await service.replay('s_1', 7)).toEqual([])
  })

  it('replay rejects unknown sessions and out-of-range cursors', async () => {
    const { service } = await seeded()
    await expect(errorCode(() => service.replay('s_missing', 0))).resolves.toBe('SESSION_NOT_FOUND')
    await expect(errorCode(() => service.replay('s_1', -1))).resolves.toBe('INVALID_SEQ')
  })
})

describe('SessionLogService restart and corruption (S-04 E12–E14)', () => {
  it('E12: a fresh service instance continues the seq counter', async () => {
    const { store } = await seeded()
    const restarted = new SessionLogService({ store, clock: new FakeClock(T0_MS) })
    await restarted.load('s_1')
    const seq = await restarted.append('s_1', {
      ts: '2026-12-02T09:00:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { title: '新标题' } },
    })
    expect(seq).toBe(8)
    const frames = await store.read('s_1')
    expect(frames[7]).toEqual({
      seq: 8,
      ts: '2026-12-02T09:00:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { title: '新标题' } },
    })
  })

  it('E13: a corrupt complete line fails the load and refuses further appends', async () => {
    const { store } = await seeded()
    const lines = store.rawLog('s_1').split('\n')
    lines[3] = 'not-json{{'
    store.seedRaw('s_1', lines.join('\n'))
    const service = new SessionLogService({ store, clock: new FakeClock(T0_MS) })
    try {
      await service.load('s_1')
      expect.unreachable()
    } catch (err) {
      expect((err as SessionError).code).toBe('SESSION_LOG_CORRUPT')
      expect((err as SessionError).message).toBe('invalid frame at line 4')
    }
    const anyFrame = frameInput(e2Frames()[3] as Event)
    await expect(errorCode(() => service.append('s_1', anyFrame))).resolves.toBe(
      'SESSION_LOG_CORRUPT',
    )
    await expect(errorCode(() => service.load('s_1'))).resolves.toBe('SESSION_LOG_CORRUPT')
  })

  it('E14: an incomplete trailing half-line is dropped and overwritten', async () => {
    const { store } = await seeded()
    store.seedRaw('s_1', `${store.rawLog('s_1')}{"seq":8,"ts":"2026-12-02T08:0`)
    const service = new SessionLogService({ store, clock: new FakeClock(T0_MS) })
    const state = await service.load('s_1')
    expect(state.lastSeq).toBe(7)
    expect(state.usage).toEqual({ inputTokens: 120, outputTokens: 45 })
    const seq = await service.append('s_1', {
      ts: '2026-12-02T08:00:09.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { pinned: true } },
    })
    expect(seq).toBe(8)
    const raw = store.rawLog('s_1')
    expect(raw.endsWith('\n')).toBe(true)
    expect(raw.split('\n').filter((line) => line.length > 0)).toHaveLength(8)
    const frames = await store.read('s_1')
    expect(frames[7]?.seq).toBe(8)
  })
})

describe('SessionLogService R10 dangling closure on load', () => {
  it('a log ending mid-turn gains one turn.cancelled and loads idle', async () => {
    const { store } = await seeded(e2Frames().slice(0, 6))
    const clock = new FakeClock(T0_MS)
    clock.advance(2400)
    const service = new SessionLogService({ store, clock })
    const state = await service.load('s_1')
    expect(state.status).toBe('idle')
    expect(state.lastSeq).toBe(7)
    const frames = await store.read('s_1')
    expect(frames[6]).toEqual({
      seq: 7,
      ts: '2026-12-02T08:00:02.400Z',
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.cancelled',
      payload: { turnId: 't_1' },
    })
    // Reloading is stable: no further closure frames.
    await service.load('s_1')
    expect(await store.read('s_1')).toHaveLength(7)
  })

  it('an approval tied to a dangling turn closes deny/cancel before the turn', async () => {
    // E3 keeps a standalone pending approval open across load; R10 closes an
    // approval whose turn is dangling, before the turn.cancelled itself, so
    // the folded status ends at idle.
    const { store } = await seeded(e2Frames().slice(0, 2))
    const service = new SessionLogService({ store, clock: new FakeClock(T0_MS + 5000) })
    await service.append('s_1', frameInput({ ...e3ApprovalRequested(), turnId: 't_1' }))
    const state = await service.load('s_1')
    expect(state.status).toBe('idle')
    const frames = await store.read('s_1')
    expect(frames[3]).toMatchObject({
      seq: 4,
      turnId: 't_1',
      type: 'approval.resolved',
      payload: { approvalId: 'a_1', decision: 'deny', by: 'cancel' },
    })
    expect(frames[4]).toMatchObject({
      seq: 5,
      turnId: 't_1',
      type: 'turn.cancelled',
      payload: { turnId: 't_1' },
    })
  })
})

describe('SessionLogService removal (S-04 E16/R21)', () => {
  it('E16: remove appends session.deleted, drops the log and 404s afterwards', async () => {
    const { store, service } = await seeded()
    const framesBefore = await store.read('s_1')
    await service.remove('s_1')
    expect(await store.read('s_1')).toEqual([])
    expect(store.rawLog('s_1')).toBe('')
    expect(framesBefore).toHaveLength(7)
    await expect(errorCode(() => service.load('s_1'))).resolves.toBe('SESSION_NOT_FOUND')
    const anyFrame = frameInput(e2Frames()[3] as Event)
    await expect(errorCode(() => service.append('s_1', anyFrame))).resolves.toBe(
      'SESSION_NOT_FOUND',
    )
    await expect(errorCode(() => service.replay('s_1', 0))).resolves.toBe('SESSION_NOT_FOUND')
  })

  it('removing or loading an unknown session is SESSION_NOT_FOUND', async () => {
    const { service } = await seeded()
    await expect(errorCode(() => service.remove('s_missing'))).resolves.toBe('SESSION_NOT_FOUND')
    await expect(errorCode(() => service.load('s_missing'))).resolves.toBe('SESSION_NOT_FOUND')
  })
})

describe('SessionLogService works with the shared FakeStorePort', () => {
  it('append/load/replay/fork run against the protocol test double', async () => {
    const store: StorePort = new FakeStorePort()
    const service = new SessionLogService({ store, clock: new FakeClock(T0_MS) })
    for (const frame of e2Frames()) {
      await service.append(frame.sessionId, frameInput(frame))
    }
    const state = await service.load('s_1')
    expect(state.status).toBe('idle')
    expect(state.lastSeq).toBe(7)
    expect((await service.replay('s_1', 6)).map((frame) => frame.seq)).toEqual([7])
    const forked = await service.fork('s_1', 7)
    expect(forked.status).toBe('idle')
    expect((await store.read('s_1')).length).toBe(7)
    expect((await store.read(forked.id)).length).toBe(7)
  })
})
