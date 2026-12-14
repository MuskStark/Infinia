import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { createApp, InMemoryEventBus } from './index.js'

/** A valid `message.delta` frame with controllable session id and seq. */
function delta(sessionId: string, seq: number): Event {
  return {
    seq,
    ts: '2026-12-01T08:00:00.000Z',
    sessionId,
    turnId: 't_1',
    type: 'message.delta',
    payload: { messageId: `m_${seq}`, part: 'text', text: `delta-${seq}` },
  }
}

interface ParsedFrame {
  id: string
  event: string
  data: string
}

/** Parses an SSE payload back into `{id, event, data}` frames (§3.3). */
function parseSseFrames(payload: string): ParsedFrame[] {
  const frames: ParsedFrame[] = []
  for (const chunk of payload.split('\n\n')) {
    if (chunk.trim() === '') continue
    let id = ''
    let event = ''
    let data = ''
    for (const line of chunk.split('\n')) {
      if (line.startsWith('id: ')) id = line.slice(4)
      else if (line.startsWith('event: ')) event = line.slice(7)
      else if (line.startsWith('data: ')) data = line.slice(6)
    }
    // Comment-only chunks (heartbeats) are not frames.
    if (id === '' && event === '' && data === '') continue
    frames.push({ id, event, data })
  }
  return frames
}

interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

function deferred(): Deferred {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/**
 * Starts an inject-based SSE request. The route ends the stream when the fake
 * request emits `close`, which aborting the controller's signal triggers.
 */
function openStream(
  app: ReturnType<typeof createApp>,
  url: string,
  headers: Record<string, string>,
) {
  const controller = new AbortController()
  const response = app.inject({
    method: 'GET',
    url,
    headers,
    signal: controller.signal,
  })
  return { response, abort: () => controller.abort() }
}

/** Yields long enough for the route to subscribe, replay and flush writes. */
async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve()
  }
  await new Promise((resolve) => setImmediate(resolve))
  await Promise.resolve()
}

async function buildApp(options: {
  replay: (sessionId: string | null, afterSeq: number) => Promise<readonly Event[]>
  subscribe: (handler: (event: Event) => void) => () => void
  heartbeatMs?: number
}) {
  return createApp({
    token: 't0k3n',
    ...options,
    ...(options.heartbeatMs === undefined ? {} : { heartbeatMs: options.heartbeatMs }),
  })
}

const AUTH = { authorization: 'Bearer t0k3n' }

afterEach(() => {
  vi.useRealTimers()
})

describe('GET /api/v1/events — frame format (§3.3)', () => {
  it('writes id/event/data frames for live events', async () => {
    const bus = new InMemoryEventBus()
    const app = await buildApp({
      replay: async () => [],
      subscribe: (handler) => bus.subscribe(handler),
    })
    const stream = openStream(app, '/api/v1/events', AUTH)
    await settle()
    bus.publish(delta('s_1', 7))
    await settle()
    stream.abort()
    const res = await stream.response
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    const frames = parseSseFrames(res.payload)
    expect(frames).toHaveLength(1)
    expect(frames[0]?.id).toBe('7')
    expect(frames[0]?.event).toBe('message.delta')
    expect(frames[0]?.data).toBe(JSON.stringify(delta('s_1', 7)))
    expect(JSON.parse(frames[0]?.data ?? '{}')).toEqual(delta('s_1', 7))
  })

  it('keeps publishing until the client disconnects', async () => {
    const bus = new InMemoryEventBus()
    const app = await buildApp({
      replay: async () => [],
      subscribe: (handler) => bus.subscribe(handler),
    })
    const stream = openStream(app, '/api/v1/events', AUTH)
    await settle()
    bus.publish(delta('s_1', 1))
    bus.publish(delta('s_1', 2))
    await settle()
    stream.abort()
    const res = await stream.response
    expect(parseSseFrames(res.payload).map((frame) => frame.id)).toEqual(['1', '2'])
  })
})

describe('GET /api/v1/events — session streams', () => {
  it('filters session streams to ?sessionId=', async () => {
    const bus = new InMemoryEventBus()
    const app = await buildApp({
      replay: async () => [],
      subscribe: (handler) => bus.subscribe(handler),
    })
    const stream = openStream(app, '/api/v1/events?sessionId=s_1', AUTH)
    await settle()
    bus.publish(delta('s_2', 1))
    bus.publish(delta('s_1', 2))
    bus.publish(delta('s_2', 3))
    await settle()
    stream.abort()
    const res = await stream.response
    expect(parseSseFrames(res.payload).map((frame) => frame.id)).toEqual(['2'])
  })

  it('delivers every session on the global stream', async () => {
    const bus = new InMemoryEventBus()
    const app = await buildApp({
      replay: async () => [],
      subscribe: (handler) => bus.subscribe(handler),
    })
    const stream = openStream(app, '/api/v1/events', AUTH)
    await settle()
    bus.publish(delta('s_2', 1))
    bus.publish(delta('s_1', 2))
    await settle()
    stream.abort()
    const res = await stream.response
    expect(parseSseFrames(res.payload).map((frame) => frame.id)).toEqual(['1', '2'])
  })

  it('requires the bearer token like every other /api/v1 route', async () => {
    const app = await buildApp({
      replay: async () => [],
      subscribe: () => () => {},
    })
    const res = await app.inject({ method: 'GET', url: '/api/v1/events' })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('UNAUTHORIZED')
  })
})

describe('GET /api/v1/events — Last-Event-ID replay (§3.3)', () => {
  it('replays only the events after the header, then live events', async () => {
    const bus = new InMemoryEventBus()
    const history: Event[] = [delta('s_1', 3), delta('s_1', 4)]
    const replayCalls: Array<[string | null, number]> = []
    const subscribed = deferred()
    const app = await buildApp({
      replay: async (sessionId, afterSeq) => {
        replayCalls.push([sessionId, afterSeq])
        return history
      },
      subscribe: (handler) => {
        subscribed.resolve()
        return bus.subscribe(handler)
      },
    })
    const stream = openStream(app, '/api/v1/events?sessionId=s_1', {
      ...AUTH,
      'last-event-id': '2',
    })
    await subscribed.promise
    await settle()
    bus.publish(delta('s_1', 5))
    await settle()
    stream.abort()
    const res = await stream.response

    expect(replayCalls).toEqual([['s_1', 2]])
    const frames = parseSseFrames(res.payload)
    // Exactly the post-`Last-Event-ID` history (3, 4) followed by the live
    // event 5 — nothing at or below the reconnect point.
    expect(frames.map((frame) => frame.id)).toEqual(['3', '4', '5'])
    expect(frames[0]?.data).toBe(JSON.stringify(delta('s_1', 3)))
    expect(frames[2]?.event).toBe('message.delta')
  })

  it('drops live events already covered by the replay snapshot', async () => {
    const bus = new InMemoryEventBus()
    const subscribed = deferred()
    let replayDone = false
    const app = await buildApp({
      replay: async (sessionId, afterSeq) => {
        // Simulate an event landing in the live bus while the log is read.
        bus.publish(delta('s_1', 3))
        replayDone = true
        return [delta('s_1', 3)]
      },
      subscribe: (handler) => {
        subscribed.resolve()
        return bus.subscribe(handler)
      },
    })
    void replayDone
    const stream = openStream(app, '/api/v1/events?sessionId=s_1', {
      ...AUTH,
      'last-event-id': '2',
    })
    await subscribed.promise
    await settle()
    stream.abort()
    const res = await stream.response
    expect(parseSseFrames(res.payload).map((frame) => frame.id)).toEqual(['3'])
  })

  it('treats a fresh connect (no header) as live-only', async () => {
    const bus = new InMemoryEventBus()
    const replayCalls: Array<[string | null, number]> = []
    const app = await buildApp({
      replay: async (sessionId, afterSeq) => {
        replayCalls.push([sessionId, afterSeq])
        return [delta('s_1', 1)]
      },
      subscribe: (handler) => bus.subscribe(handler),
    })
    const stream = openStream(app, '/api/v1/events?sessionId=s_1', AUTH)
    await settle()
    bus.publish(delta('s_1', 2))
    await settle()
    stream.abort()
    const res = await stream.response
    expect(replayCalls).toEqual([])
    expect(parseSseFrames(res.payload).map((frame) => frame.id)).toEqual(['2'])
  })
})

describe('GET /api/v1/events — replay-end boundary (specs/http R46)', () => {
  it('marks the end of the replayed burst with a `: replay-end` comment', async () => {
    const bus = new InMemoryEventBus()
    const app = await buildApp({
      replay: async () => [delta('s_1', 1), delta('s_1', 2)],
      subscribe: (handler) => bus.subscribe(handler),
    })
    const stream = openStream(app, '/api/v1/events?sessionId=s_1', {
      ...AUTH,
      'last-event-id': '0',
    })
    await settle()
    stream.abort()
    const res = await stream.response
    const frames = parseSseFrames(res.payload)
    expect(frames.map((frame) => frame.id)).toEqual(['1', '2'])
    // The comment comes after the replayed frames and before any live frame,
    // so a hydration consumer can fold the history and close the connection
    // (specs/web R42: the pump is the tab's only long-lived SSE).
    expect(res.payload).toContain(': replay-end\n\n')
    expect(res.payload.indexOf(': replay-end')).toBeGreaterThan(res.payload.lastIndexOf('data: '))
  })

  it('writes live events after the replay-end comment without repeating it', async () => {
    const bus = new InMemoryEventBus()
    const app = await buildApp({
      replay: async () => [delta('s_1', 1)],
      subscribe: (handler) => bus.subscribe(handler),
    })
    const stream = openStream(app, '/api/v1/events?sessionId=s_1', {
      ...AUTH,
      'last-event-id': '0',
    })
    await settle()
    bus.publish(delta('s_1', 2))
    await settle()
    stream.abort()
    const res = await stream.response
    expect(parseSseFrames(res.payload).map((frame) => frame.id)).toEqual(['1', '2'])
    expect(res.payload.split(': replay-end')).toHaveLength(2)
    expect(res.payload.indexOf(': replay-end')).toBeLessThan(res.payload.indexOf('id: 2'))
  })

  it('sends no replay-end comment on a fresh connect without Last-Event-ID', async () => {
    const bus = new InMemoryEventBus()
    const app = await buildApp({
      replay: async () => [],
      subscribe: (handler) => bus.subscribe(handler),
    })
    const stream = openStream(app, '/api/v1/events', AUTH)
    await settle()
    bus.publish(delta('s_1', 1))
    await settle()
    stream.abort()
    const res = await stream.response
    expect(parseSseFrames(res.payload).map((frame) => frame.id)).toEqual(['1'])
    expect(res.payload).not.toContain(': replay-end')
  })
})

describe('GET /api/v1/events — heartbeat and disconnect cleanup', () => {
  it('sends heartbeat comments while idle', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const bus = new InMemoryEventBus()
    const app = await buildApp({
      replay: async () => [],
      subscribe: (handler) => bus.subscribe(handler),
      heartbeatMs: 15_000,
    })
    const stream = openStream(app, '/api/v1/events', AUTH)
    await settle()
    await vi.advanceTimersByTimeAsync(30_000)
    await settle()
    stream.abort()
    const res = await stream.response
    expect(res.payload).toContain(': heartbeat\n\n')
    expect(parseSseFrames(res.payload)).toHaveLength(0)
  })

  it('unsubscribes and stops the heartbeat when the client disconnects', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const bus = new InMemoryEventBus()
    let active = 0
    let unsubscribed = false
    const app = await buildApp({
      replay: async () => [],
      subscribe: (handler) => {
        active += 1
        const remove = bus.subscribe(handler)
        return () => {
          active -= 1
          unsubscribed = true
          remove()
        }
      },
      heartbeatMs: 15_000,
    })
    const stream = openStream(app, '/api/v1/events', AUTH)
    await settle()
    expect(active).toBe(1)
    stream.abort()
    await stream.response
    expect(unsubscribed).toBe(true)
    expect(active).toBe(0)

    // A late publish after disconnect must not reach anything: the bus has no
    // subscribers left, so this cannot crash the closed stream.
    bus.publish(delta('s_1', 1))
    expect(bus.subscriberCount()).toBe(0)
  })
})
