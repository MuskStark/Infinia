import { describe, expect, it, vi } from 'vitest'
import { dirtyKeyOf, SessionPersistence, type SavedSession, type SessionStore } from './persistence.js'
import type { AssemblerSnapshot } from '../protocol.js'

function snapshotOf(sid: string, chunks: number, totalChunks: number | null): AssemblerSnapshot {
  return {
    sid,
    meta: null,
    totalChunks,
    chunks: Array.from({ length: chunks }, (_, index) => ({ index, dataB64: 'AAA' })),
    pending: [],
    stashed: [],
  }
}

/** An in-memory store recording every operation. */
function fakeStore(): SessionStore & { records: Map<string, SavedSession>; puts: string[]; removes: string[] } {
  const records = new Map<string, SavedSession>()
  return {
    records,
    puts: [],
    removes: [],
    async list() {
      return [...records.values()]
    },
    async put(session) {
      records.set(session.sid, session)
      this.puts.push(session.sid)
    },
    async remove(sid) {
      records.delete(sid)
      this.removes.push(sid)
    },
  }
}

describe('dirtyKeyOf (R16)', () => {
  it('is sid:totalChunks:recovered', () => {
    expect(dirtyKeyOf(snapshotOf('0a1b2c3d4e5f', 3, 10))).toBe('0a1b2c3d4e5f:10:3')
    expect(dirtyKeyOf(snapshotOf('0a1b2c3d4e5f', 3, null))).toBe('0a1b2c3d4e5f:-1:3')
  })
})

describe('SessionPersistence (R16)', () => {
  it('flush writes a changed dirty key and skips an unchanged one', async () => {
    const store = fakeStore()
    const persistence = new SessionPersistence(store)
    persistence.markDirty('sid-a', snapshotOf('sid-a', 1, 4))
    expect(await persistence.flush(1000)).toBe(1)
    expect(store.puts).toEqual(['sid-a'])
    // Same key again: no write.
    persistence.markDirty('sid-a', snapshotOf('sid-a', 1, 4))
    expect(await persistence.flush(1100)).toBe(0)
    // Key change: one write.
    persistence.markDirty('sid-a', snapshotOf('sid-a', 2, 4))
    expect(await persistence.flush(1200)).toBe(1)
    expect(store.puts).toEqual(['sid-a', 'sid-a'])
  })

  it('hydrate restores newest first and re-arms the write policy', async () => {
    const store = fakeStore()
    await store.put({ sid: 'old', updatedAt: 100, snapshot: snapshotOf('old', 1, 2) })
    await store.put({ sid: 'new', updatedAt: 200, snapshot: snapshotOf('new', 2, 2) })
    const persistence = new SessionPersistence(store)
    const restored = await persistence.hydrate()
    expect(restored.map((session) => session.sid)).toEqual(['new', 'old'])
    // A session just hydrated is not rewritten until its key changes again.
    persistence.markDirty('new', snapshotOf('new', 2, 2))
    expect(await persistence.flush(300)).toBe(0)
    persistence.markDirty('new', snapshotOf('new', 3, 2))
    expect(await persistence.flush(400)).toBe(1)
  })

  it('remove drops the record and future writes re-arm', async () => {
    const store = fakeStore()
    const persistence = new SessionPersistence(store)
    persistence.markDirty('sid-a', snapshotOf('sid-a', 1, 2))
    await persistence.flush(1000)
    await persistence.remove('sid-a')
    expect(store.removes).toEqual(['sid-a'])
    expect(store.records.has('sid-a')).toBe(false)
    // Receiving the same sid again writes fresh.
    persistence.markDirty('sid-a', snapshotOf('sid-a', 1, 2))
    expect(await persistence.flush(1200)).toBe(1)
  })

  it('flushes every 2 seconds while started', async () => {
    vi.useFakeTimers()
    try {
      const store = fakeStore()
      const persistence = new SessionPersistence(store)
      const flushSpy = vi.spyOn(persistence, 'flush')
      persistence.start()
      vi.advanceTimersByTime(2100)
      expect(flushSpy).toHaveBeenCalled()
      persistence.stop()
      flushSpy.mockClear()
      vi.advanceTimersByTime(6000)
      expect(flushSpy).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
