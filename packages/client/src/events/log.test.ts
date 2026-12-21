import { describe, expect, it, vi } from 'vitest'
import type { Event } from '@infinia/v2-protocol'

import { EventLog } from './log.js'

// Card F0.4 tests for EventLog: seq ordering under out-of-order arrival and
// reconnect replay, duplicate dropping, live subscription with unsubscribe.

function makeEvent(seq: number): Event {
  return {
    seq,
    ts: '2026-12-01T08:00:00.000Z',
    sessionId: 's_1',
    turnId: null,
    type: 'message.delta',
    payload: { messageId: `m_${String(seq)}`, part: 'text', text: `t${String(seq)}` },
  }
}

describe('EventLog', () => {
  it('keeps events sorted by seq across out-of-order pushes', () => {
    const log = new EventLog()
    log.push(makeEvent(3))
    log.push(makeEvent(1))
    log.push(makeEvent(2))
    expect(log.all().map((event) => event.seq)).toEqual([1, 2, 3])
    expect(log.lastSeq()).toBe(3)
  })

  it('inserts replayed lower-seq events at the right position', () => {
    const log = new EventLog()
    log.push(makeEvent(5))
    log.push(makeEvent(7))
    log.push(makeEvent(6))
    expect(log.all().map((event) => event.seq)).toEqual([5, 6, 7])
    expect(log.lastSeq()).toBe(7)
  })

  it('drops duplicate seq without notifying subscribers', () => {
    const log = new EventLog()
    const listener = vi.fn()
    log.subscribe(listener)
    log.push(makeEvent(1))
    log.push(makeEvent(1))
    expect(log.all().map((event) => event.seq)).toEqual([1])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('accepts a seq again after a reset dropped it', () => {
    const log = new EventLog()
    log.push(makeEvent(1))
    log.reset()
    log.push(makeEvent(1))
    expect(log.all().map((event) => event.seq)).toEqual([1])
  })

  it('looks a duplicate seq up without scanning the stored events', () => {
    // A history replay pushes thousands of frames; a linear duplicate scan
    // makes that quadratic. Every stored event is an own object, so the scan
    // would have to read each one's `seq` — none may be read.
    const log = new EventLog()
    for (let seq = 1; seq <= 500; seq += 1) log.push(makeEvent(seq))
    let reads = 0
    for (const event of log.all()) {
      Object.defineProperty(event, 'seq', {
        get: () => {
          reads += 1
          return 0
        },
      })
    }
    // Placing the new frame reads the tail's seq once — never the log.
    log.push(makeEvent(501))
    log.push(makeEvent(500))
    expect(reads).toBeLessThanOrEqual(1)
    expect(log.all().length).toBe(501)
  })

  it('pushes to subscribers until unsubscribed', () => {
    const log = new EventLog()
    const listener = vi.fn()
    const unsubscribe = log.subscribe(listener)
    log.push(makeEvent(1))
    unsubscribe()
    log.push(makeEvent(2))
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener.mock.calls[0]?.[0]?.seq).toBe(1)
  })

  it('supports several independent subscribers', () => {
    const log = new EventLog()
    const a = vi.fn()
    const b = vi.fn()
    log.subscribe(a)
    const stopB = log.subscribe(b)
    stopB()
    log.push(makeEvent(9))
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).not.toHaveBeenCalled()
  })

  it('reports null lastSeq and empties on reset, keeping subscriptions', () => {
    const log = new EventLog()
    expect(log.lastSeq()).toBeNull()
    const listener = vi.fn()
    log.subscribe(listener)
    log.push(makeEvent(1))
    log.reset()
    expect(log.all()).toEqual([])
    expect(log.lastSeq()).toBeNull()
    log.push(makeEvent(2))
    expect(listener).toHaveBeenCalledTimes(2)
    expect(log.lastSeq()).toBe(2)
  })
})
