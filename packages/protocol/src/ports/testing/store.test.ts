import { describe, expect, it } from 'vitest'

import type { SessionEventInput } from '../store.js'
import { FakeStorePort } from './store.js'

const TS = '2026-12-01T08:00:00.000Z'

function turnEvent(sessionId: string, turnId: string): SessionEventInput {
  return {
    ts: TS,
    sessionId,
    turnId,
    type: 'turn.started',
    payload: { turnId },
  }
}

describe('FakeStorePort', () => {
  it('drives the key-value half', async () => {
    const store = new FakeStorePort()
    await expect(store.get('missing')).resolves.toBeNull()
    await store.set('p/a', { n: 1 })
    await store.set('p/b', 'two')
    await store.set('q/c', true)
    await expect(store.list('p/')).resolves.toEqual(['p/a', 'p/b'])
    await expect(store.get('p/a')).resolves.toEqual({ n: 1 })
    await expect(store.delete('p/a')).resolves.toBe(true)
    await expect(store.delete('p/a')).resolves.toBe(false)
    await expect(store.get('p/a')).resolves.toBeNull()
  })

  it('assigns monotonic seq and honors afterSeq on read', async () => {
    const store = new FakeStorePort()
    await expect(store.append('s_1', turnEvent('s_1', 't_1'))).resolves.toBe(1)
    await expect(store.append('s_1', turnEvent('s_1', 't_2'))).resolves.toBe(2)
    await expect(store.append('s_1', turnEvent('s_1', 't_3'))).resolves.toBe(3)

    const all = await store.read('s_1')
    expect(all.map((event) => event.seq)).toEqual([1, 2, 3])
    const replay = await store.read('s_1', { afterSeq: 1 })
    expect(replay.map((event) => event.seq)).toEqual([2, 3])
    await expect(store.read('s_missing')).resolves.toEqual([])
  })

  it('rewinds via truncate and forks via copy without cross-talk', async () => {
    const store = new FakeStorePort()
    for (const turnId of ['t_1', 't_2', 't_3']) {
      await store.append('s_1', turnEvent('s_1', turnId))
    }
    await store.truncate('s_1', 2)
    expect((await store.read('s_1')).map((event) => event.seq)).toEqual([1, 2])
    // Appending after rewind continues from the pre-truncation maximum
    // (S-04 R4): seq 3, already issued to t_3, is never re-issued.
    await expect(store.append('s_1', turnEvent('s_1', 't_4'))).resolves.toBe(4)

    await expect(store.copy('s_1', 's_2', { throughSeq: 2 })).resolves.toBe(2)
    const forked = await store.read('s_2')
    expect(forked.map((event) => event.seq)).toEqual([1, 2])
    expect(forked.every((event) => event.sessionId === 's_2')).toBe(true)
    // The two logs are independent.
    await store.append('s_2', turnEvent('s_2', 't_9'))
    expect((await store.read('s_1')).map((event) => event.seq)).toEqual([1, 2, 4])

    await expect(store.copy('s_1', 's_2')).rejects.toMatchObject({
      code: 'SESSION_LOG_EXISTS',
    })
  })

  it('keeps the seq counter monotonic across truncate', async () => {
    const store = new FakeStorePort()
    for (const turnId of ['t_1', 't_2', 't_3', 't_4', 't_5']) {
      await store.append('s_1', turnEvent('s_1', turnId))
    }

    // Truncate back to seq 2: the counter must not rewind, so no seq in 3..5
    // is ever re-issued (S-04 R4/E7).
    await store.truncate('s_1', 2)
    await expect(store.append('s_1', turnEvent('s_1', 't_6'))).resolves.toBe(6)
    await expect(store.append('s_1', turnEvent('s_1', 't_7'))).resolves.toBe(7)
    expect((await store.read('s_1')).map((event) => event.seq)).toEqual([1, 2, 6, 7])

    // Deleting the session drops the log and the counter with it (S-04 R21).
    await store.deleteSession('s_1')
    await expect(store.append('s_1', turnEvent('s_1', 't_1'))).resolves.toBe(1)
  })

  it('surfaces corrupt logs and supports session deletion', async () => {
    const store = new FakeStorePort()
    await store.append('s_bad', turnEvent('s_bad', 't_1'))
    store.seedCorruptLine('s_bad')
    await expect(store.read('s_bad')).rejects.toMatchObject({
      code: 'SESSION_LOG_CORRUPT',
    })
    await store.deleteSession('s_bad')
    await expect(store.read('s_bad')).resolves.toEqual([])
  })

  it('lists the sessions that hold frames, sorted and deduplicated', async () => {
    const store = new FakeStorePort()
    await expect(store.listSessions()).resolves.toEqual([])
    await store.append('s_2', turnEvent('s_2', 't_1'))
    await store.append('s_1', turnEvent('s_1', 't_1'))
    await store.append('s_1', turnEvent('s_1', 't_2'))
    await expect(store.listSessions()).resolves.toEqual(['s_1', 's_2'])
    await store.deleteSession('s_1')
    await expect(store.listSessions()).resolves.toEqual(['s_2'])
  })
})
