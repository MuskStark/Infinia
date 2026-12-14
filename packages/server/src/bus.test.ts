import { describe, expect, it } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { DEFAULT_LOG_CAPACITY, InMemoryEventBus } from './bus.js'

function delta(sessionId: string, seq: number): Event {
  return {
    seq,
    ts: '2026-12-01T08:00:00.000Z',
    sessionId,
    turnId: null,
    type: 'session.created',
    payload: { sessionId },
  }
}

describe('InMemoryEventBus', () => {
  it('publishes to every current subscriber in delivery order', () => {
    const bus = new InMemoryEventBus()
    const seenA: number[] = []
    const seenB: number[] = []
    bus.subscribe((event) => seenA.push(event.seq))
    bus.subscribe((event) => seenB.push(event.seq))
    bus.publish(delta('s_1', 1))
    bus.publish(delta('s_1', 2))
    expect(seenA).toEqual([1, 2])
    expect(seenB).toEqual([1, 2])
  })

  it('stops delivering after unsubscribe', () => {
    const bus = new InMemoryEventBus()
    const seen: number[] = []
    const unsubscribe = bus.subscribe((event) => seen.push(event.seq))
    bus.publish(delta('s_1', 1))
    unsubscribe()
    bus.publish(delta('s_1', 2))
    expect(seen).toEqual([1])
    expect(bus.subscriberCount()).toBe(0)
  })

  it('replays session events above afterSeq from the in-memory log', () => {
    const bus = new InMemoryEventBus()
    bus.publish(delta('s_1', 1))
    bus.publish(delta('s_2', 1))
    bus.publish(delta('s_1', 2))
    bus.publish(delta('s_1', 3))
    expect(bus.replay('s_1', 2).map((event) => event.seq)).toEqual([3])
    expect(bus.replay('s_1', 0).map((event) => event.seq)).toEqual([1, 2, 3])
    expect(bus.replay(null, 0).map((event) => event.sessionId)).toEqual([
      's_1',
      's_2',
      's_1',
      's_1',
    ])
  })

  it('keeps only the newest logCapacity events and reports the evicted ones', () => {
    const bus = new InMemoryEventBus({ logCapacity: 3 })
    for (let seq = 1; seq <= 5; seq += 1) bus.publish(delta('s_1', seq))
    expect(bus.replay('s_1', 0).map((event) => event.seq)).toEqual([3, 4, 5])
    expect(bus.evictedCount()).toBe(2)
    // 1 and 2 are gone: a resume from before them is incomplete.
    expect(bus.replayIsTruncated(0)).toBe(true)
    expect(bus.replayIsTruncated(1)).toBe(true)
    // Everything above 2 is still retained.
    expect(bus.replayIsTruncated(2)).toBe(false)
    expect(bus.replayIsTruncated(4)).toBe(false)
  })

  it('defaults to a bounded capacity and never reports truncation while under it', () => {
    expect(DEFAULT_LOG_CAPACITY).toBeGreaterThan(0)
    const bus = new InMemoryEventBus()
    for (let seq = 1; seq <= DEFAULT_LOG_CAPACITY; seq += 1) bus.publish(delta('s_1', seq))
    expect(bus.evictedCount()).toBe(0)
    expect(bus.replayIsTruncated(0)).toBe(false)
    expect(bus.replay(null, 0)).toHaveLength(DEFAULT_LOG_CAPACITY)
    bus.publish(delta('s_1', DEFAULT_LOG_CAPACITY + 1))
    expect(bus.evictedCount()).toBe(1)
    expect(bus.replay(null, 0)).toHaveLength(DEFAULT_LOG_CAPACITY)
    expect(bus.replay(null, 0).at(-1)?.seq).toBe(DEFAULT_LOG_CAPACITY + 1)
  })

  it('rejects a capacity below 1', () => {
    expect(() => new InMemoryEventBus({ logCapacity: 0 })).toThrow(RangeError)
  })
})
