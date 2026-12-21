import { EventEmitter } from 'node:events'
import { createConnection } from 'node:net'
import { ServerResponse } from 'node:http'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { createApp, InMemoryEventBus } from './index.js'
import {
  DEFAULT_MAX_PAUSED_BYTES,
  SseFrameWriter,
  serializeReplayTruncated,
} from './sse.js'

/** A `message.delta` frame carrying `size` characters of text. */
function bigDelta(seq: number, size: number): Event {
  return {
    seq,
    ts: '2026-12-01T08:00:00.000Z',
    sessionId: 's_1',
    turnId: 't_1',
    type: 'message.delta',
    payload: { messageId: `m_${seq}`, part: 'text', text: 'x'.repeat(size) },
  }
}

/** A `ServerResponse` stand-in whose `write()` result is scripted. */
function fakeRaw() {
  const emitter = new EventEmitter()
  const write = vi.fn((_chunk: string): boolean => true)
  const raw = Object.assign(emitter, { write }) as unknown as ServerResponse
  return { raw, write, emitter }
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SseFrameWriter — backpressure (specs/http R46)', () => {
  it('pauses on a false write and resumes the queued frames on drain, in order', () => {
    const { raw, write, emitter } = fakeRaw()
    const overflow = vi.fn()
    const writer = new SseFrameWriter(raw, 1000, overflow)
    write.mockReturnValueOnce(false)
    expect(writer.offer('a')).toBe(true)
    expect(writer.offer('b')).toBe(true)
    expect(writer.offer('c')).toBe(true)
    // The socket said "wait": one frame written, the rest queued.
    expect(write).toHaveBeenCalledTimes(1)
    expect(writer.queuedChars).toBe(2)
    emitter.emit('drain')
    expect(write.mock.calls.map((call) => call[0])).toEqual(['a', 'b', 'c'])
    expect(writer.queuedChars).toBe(0)
    expect(overflow).not.toHaveBeenCalled()
  })

  it('tears the connection down when the paused queue exceeds its bound', () => {
    const { raw, write, emitter } = fakeRaw()
    const overflow = vi.fn()
    const writer = new SseFrameWriter(raw, 6, overflow)
    write.mockReturnValueOnce(false)
    expect(writer.offer('12345')).toBe(true)
    expect(writer.offer('a')).toBe(true)
    // Two queued, six more: the six-character budget is exceeded.
    expect(writer.offer('bcdefg')).toBe(false)
    expect(overflow).toHaveBeenCalledTimes(1)
    expect(writer.closed).toBe(true)
    expect(emitter.listenerCount('drain')).toBe(0)
    // Nothing more is written, even after a drain and further offers.
    emitter.emit('drain')
    expect(writer.offer('z')).toBe(false)
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('drops offers after close and does not touch the socket', async () => {
    const { raw, write } = fakeRaw()
    const writer = new SseFrameWriter(raw, 10, () => undefined)
    writer.close()
    expect(writer.offer('a')).toBe(false)
    expect(await writer.writeBurst('a')).toBe(false)
    expect(write).not.toHaveBeenCalled()
  })

  it('exposes a bounded default queue', () => {
    expect(DEFAULT_MAX_PAUSED_BYTES).toBeGreaterThan(0)
  })
})

describe('GET /api/v1/events — truncated replay marker (specs/http R46)', () => {
  it('writes `: replay-truncated` right after `: replay-end` when the history is incomplete', async () => {
    const bus = new InMemoryEventBus({ logCapacity: 2 })
    for (let seq = 1; seq <= 4; seq += 1) bus.publish(bigDelta(seq, 1))
    const app = await createApp({
      token: 't0k3n',
      replay: async (sessionId, afterSeq) => bus.replay(sessionId, afterSeq),
      replayTruncated: (_sessionId, afterSeq) => bus.replayIsTruncated(afterSeq),
      subscribe: (handler) => bus.subscribe(handler),
    })
    const controller = new AbortController()
    const response = app.inject({
      method: 'GET',
      url: '/api/v1/events',
      headers: { authorization: 'Bearer t0k3n', 'last-event-id': '1' },
      signal: controller.signal,
    })
    await settle()
    controller.abort()
    const res = await response
    expect(res.payload).toContain(serializeReplayTruncated())
    expect(res.payload.indexOf(': replay-end')).toBeLessThan(res.payload.indexOf(': replay-truncated'))
  })

  it('writes no truncated marker when everything after Last-Event-ID is retained', async () => {
    const bus = new InMemoryEventBus({ logCapacity: 2 })
    for (let seq = 1; seq <= 4; seq += 1) bus.publish(bigDelta(seq, 1))
    const app = await createApp({
      token: 't0k3n',
      replay: async (sessionId, afterSeq) => bus.replay(sessionId, afterSeq),
      replayTruncated: (_sessionId, afterSeq) => bus.replayIsTruncated(afterSeq),
      subscribe: (handler) => bus.subscribe(handler),
    })
    const controller = new AbortController()
    const response = app.inject({
      method: 'GET',
      url: '/api/v1/events',
      headers: { authorization: 'Bearer t0k3n', 'last-event-id': '3' },
      signal: controller.signal,
    })
    await settle()
    controller.abort()
    const res = await response
    expect(res.payload).toContain(': replay-end')
    expect(res.payload).not.toContain('replay-truncated')
  })
})

interface SocketRig {
  socket: ReturnType<typeof createConnection>
  received(): string
  closed: Promise<void>
}

/** A real loopback listener (port 0) and one client that never reads. */
async function openUnreadClient(
  app: ReturnType<typeof createApp>,
  subscribed: () => boolean,
): Promise<SocketRig> {
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  const socket = createConnection({ port: address.port, host: '127.0.0.1' })
  let received = ''
  socket.on('data', (chunk: Buffer) => {
    received += chunk.toString('utf8')
  })
  const closed = new Promise<void>((resolve) => {
    socket.on('close', () => resolve())
  })
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('error', reject)
  })
  socket.write(
    'GET /api/v1/events HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer t0k3n\r\nAccept: text/event-stream\r\n\r\n',
  )
  socket.pause()
  // The route must have subscribed before anything is published.
  await vi.waitFor(() => expect(subscribed()).toBe(true))
  return { socket, received: () => received, closed }
}

/** The event-frame writes of a spied `ServerResponse.prototype.write`. */
function frameWrites(write: { mock: { calls: unknown[][] } }): number {
  return write.mock.calls.filter((call) => typeof call[0] === 'string' && /^(id: |: )/.test(call[0])).length
}

/**
 * Publishes until the server stops writing frames for a while, and returns
 * how many were published and how many reached the socket.
 */
async function publishUntilStalled(
  bus: InMemoryEventBus,
  write: { mock: { calls: unknown[][] } },
  total: number,
): Promise<{ published: number; written: number }> {
  let published = 0
  let stable = 0
  let last = -1
  while (published < total && stable < 8) {
    bus.publish(bigDelta(published + 1, 256 * 1024))
    published += 1
    await settle()
    const calls = frameWrites(write)
    stable = calls === last ? stable + 1 : 0
    last = calls
  }
  expect(published).toBeLessThan(total) // the socket really applied backpressure
  expect(last).toBeLessThan(published) // frames are queued, not written
  return { published, written: last }
}

describe('GET /api/v1/events — socket backpressure (specs/http R46)', () => {
  it('stops writing to a client that does not read and delivers the queue after it resumes', async () => {
    const write = vi.spyOn(ServerResponse.prototype, 'write')
    const bus = new InMemoryEventBus()
    const app = await createApp({
      token: 't0k3n',
      replay: async () => [],
      subscribe: (handler) => bus.subscribe(handler),
      maxPausedBytes: 128 * 1024 * 1024,
    })
    const rig = await openUnreadClient(app, () => bus.subscriberCount() === 1)
    try {
      const { published } = await publishUntilStalled(bus, write, 600)
      const stalledAt = frameWrites(write)
      // More events: none of them reaches the socket while it is paused.
      for (let seq = published + 1; seq <= published + 40; seq += 1) bus.publish(bigDelta(seq, 1024))
      await settle()
      await settle()
      expect(frameWrites(write)).toBe(stalledAt)
      const expected = published + 40
      rig.socket.resume()
      await vi.waitFor(
        () => {
          expect(rig.received().match(/event: message\.delta/g)).toHaveLength(expected)
        },
        { timeout: 10_000 },
      )
    } finally {
      rig.socket.destroy()
      await app.close()
    }
  }, 30_000)

  it('destroys the connection and releases the subscriber when the queue overflows', async () => {
    const bus = new InMemoryEventBus()
    let active = 0
    const app = await createApp({
      token: 't0k3n',
      replay: async () => [],
      subscribe: (handler) => {
        active += 1
        const remove = bus.subscribe(handler)
        return () => {
          active -= 1
          remove()
        }
      },
      maxPausedBytes: 300_000,
    })
    const rig = await openUnreadClient(app, () => active === 1)
    try {
      for (let seq = 1; seq <= 1200 && active === 1; seq += 1) {
        bus.publish(bigDelta(seq, 256 * 1024))
        await settle()
      }
      await vi.waitFor(() => expect(active).toBe(0), { timeout: 10_000 })
      // A paused socket only observes the server's FIN once it reads again.
      rig.socket.resume()
      await rig.closed
      expect(bus.subscriberCount()).toBe(0)
    } finally {
      rig.socket.destroy()
      await app.close()
    }
  }, 30_000)
})

describe('GET /api/v1/events — overflowed live merge during the replay (specs/http R46)', () => {
  it('does not claim replay-end when live frames had to be dropped during the burst', async () => {
    // A hydration consumer treats `: replay-end` as the only proof of a
    // complete history (specs/web R24) and never replays a hydrated session
    // again. When live frames arriving while the log is being read overflow
    // the pending budget, history has a HOLE — claiming completeness here
    // would pin that hole forever, so the connection must end WITHOUT the
    // boundary and the client replays the whole log again.
    const bus = new InMemoryEventBus()
    let active = 0
    let releaseReplay!: () => void
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve
    })
    const app = await createApp({
      token: 't0k3n',
      replay: async () => {
        // One live frame arrives while the log is being read; it alone
        // overflows the tiny pending budget (droppedLive).
        bus.publish(bigDelta(1, 4096))
        await replayGate
        return [bigDelta(2, 10)]
      },
      subscribe: (handler) => {
        active += 1
        const remove = bus.subscribe(handler)
        return () => {
          active -= 1
          remove()
        }
      },
      maxPausedBytes: 1024,
    })
    // A real loopback connection (the teardown destroys the socket, which
    // `app.inject` reports as a transport error instead of a payload).
    await app.listen({ port: 0, host: '127.0.0.1' })
    const address = app.server.address()
    if (address === null || typeof address === 'string') throw new Error('no TCP address')
    const socket = createConnection({ port: address.port, host: '127.0.0.1' })
    let received = ''
    socket.on('data', (chunk: Buffer) => {
      received += chunk.toString('utf8')
    })
    const closed = new Promise<void>((resolve) => {
      socket.on('close', () => resolve())
    })
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve())
        socket.once('error', reject)
      })
      socket.write(
        'GET /api/v1/events?sessionId=s_1 HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer t0k3n\r\nAccept: text/event-stream\r\nlast-event-id: 0\r\n\r\n',
      )
      // The route subscribes before reading the log: once subscribed, the
      // live frame published inside `replay()` lands in the pending merge.
      await vi.waitFor(() => expect(active).toBe(1), { timeout: 5000 })
      releaseReplay()
      await vi.waitFor(() => expect(received).toContain('id: 2'), { timeout: 5000 })
      await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 2000))])
      // The history frame reached the client, the dropped live frame did not,
      // and the boundary was never claimed.
      expect(received).toContain('id: 2')
      expect(received).not.toContain('id: 1')
      expect(received).not.toContain(': replay-end')
    } finally {
      socket.destroy()
      await app.close()
    }
  }, 15_000)
})
