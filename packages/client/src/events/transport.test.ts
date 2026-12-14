import { describe, expect, it, vi } from 'vitest'
import type { Event } from '@infinia/v2-protocol'

import { connectEvents } from './transport.js'

// Card F0.4 tests for the transport layer: request shape (bearer auth,
// Last-Event-ID, sessionId query), non-2xx errors, invalid-frame skipping,
// and normal termination on abort. The network is a hand-written fake fetch.

function deltaFrame(seq: number, text: string): string {
  return JSON.stringify({
    seq,
    ts: '2026-12-01T08:00:00.000Z',
    sessionId: 's_1',
    turnId: null,
    type: 'message.delta',
    payload: { messageId: 'm_1', part: 'text', text },
  })
}

interface CapturedRequest {
  url: URL
  headers: Headers
}

function makeFakeFetch(chunksPerAttempt: string[][]): {
  fetch: typeof fetch
  requests: CapturedRequest[]
} {
  const requests: CapturedRequest[] = []
  let attempt = 0
  const fake: typeof fetch = async (input, init) => {
    requests.push({ url: new URL(String(input)), headers: new Headers(init?.headers) })
    const chunks = chunksPerAttempt[Math.min(attempt, chunksPerAttempt.length - 1)]!
    attempt += 1
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder()
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
          controller.close()
        },
      }),
      { status: 200 },
    )
  }
  return { fetch: fake, requests }
}

async function collect(
  opts: Parameters<typeof connectEvents>[0],
): Promise<{ events: Event[]; invalid: string[] }> {
  const events: Event[] = []
  const invalid: string[] = []
  for await (const event of connectEvents({ ...opts, onInvalid: (raw) => invalid.push(raw) })) {
    events.push(event)
  }
  return { events, invalid }
}

describe('connectEvents', () => {
  it('requests /api/v1/events with bearer auth, Last-Event-ID and sessionId', async () => {
    const { fetch, requests } = makeFakeFetch([['data: ' + deltaFrame(8, 'hi') + '\n\n']])
    const { events } = await collect({
      baseUrl: 'http://test.local',
      token: 't0k3n',
      sessionId: 's_1',
      lastEventId: '7',
      fetchImpl: fetch,
    })
    expect(events.map((event) => event.seq)).toEqual([8])
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url.origin).toBe('http://test.local')
    expect(requests[0]!.url.pathname).toBe('/api/v1/events')
    expect(requests[0]!.url.searchParams.get('sessionId')).toBe('s_1')
    expect(requests[0]!.headers.get('authorization')).toBe('Bearer t0k3n')
    expect(requests[0]!.headers.get('last-event-id')).toBe('7')
  })

  it('omits the sessionId query parameter when not given', async () => {
    const { fetch, requests } = makeFakeFetch([['data: ' + deltaFrame(1, 'hi') + '\n\n']])
    await collect({ baseUrl: 'http://test.local/', token: 't0k3n', fetchImpl: fetch })
    expect(requests[0]!.url.pathname).toBe('/api/v1/events')
    expect(requests[0]!.url.searchParams.get('sessionId')).toBeNull()
    expect(requests[0]!.headers.get('last-event-id')).toBeNull()
  })

  it('throws `events http <status>` on non-2xx responses', async () => {
    const failing: typeof fetch = async () => new Response('nope', { status: 503 })
    await expect(
      collect({ baseUrl: 'http://test.local', token: 't', fetchImpl: failing }),
    ).rejects.toThrow('events http 503')
  })

  it('skips frames that are not valid JSON or fail the protocol schema', async () => {
    const chunks = [
      'data: {not json\n\n',
      'data: {"seq":"wrong","type":"message.delta"}\n\n',
      'data: ' + deltaFrame(3, 'ok') + '\n\n',
      'event: message.delta\ndata: {"no":"payload"}\n\n',
    ]
    const { fetch } = makeFakeFetch([chunks])
    const { events, invalid } = await collect({
      baseUrl: 'http://test.local',
      token: 't',
      fetchImpl: fetch,
    })
    expect(events.map((event) => event.seq)).toEqual([3])
    expect(invalid).toEqual(['{not json', '{"seq":"wrong","type":"message.delta"}', '{"no":"payload"}'])
  })

  it('ends iteration normally when the signal aborts mid-stream', async () => {
    const encoder = new TextEncoder()
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined
    const aborting: typeof fetch = async (_input, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
          controller.enqueue(encoder.encode('data: ' + deltaFrame(1, 'before abort') + '\n\n'))
        },
      })
      init?.signal?.addEventListener('abort', () => streamController?.error(new Error('aborted')), {
        once: true,
      })
      return new Response(body, { status: 200 })
    }

    const controller = new AbortController()
    const events: Event[] = []
    for await (const event of connectEvents({
      baseUrl: 'http://test.local',
      token: 't',
      signal: controller.signal,
      fetchImpl: aborting,
    })) {
      events.push(event)
      controller.abort()
    }
    expect(events.map((event) => event.seq)).toEqual([1])
  })

  describe('stopAfterReplay (specs/http R46, specs/web R42)', () => {
    /** A server-like body: replayed frames, the boundary comment, then idle. */
    function replayBody(init?: {
      onRequestAbort?: () => void
    }): ReadableStream<Uint8Array> {
      const encoder = new TextEncoder()
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: ' + deltaFrame(1, 'replayed') + '\n\n'))
          controller.enqueue(encoder.encode(': replay-end\n\n'))
          // The real server keeps the connection open for live frames after
          // the replay; only a client abort (cancel) ever ends it.
        },
        cancel() {
          init?.onRequestAbort?.()
        },
      })
    }

    it('ends iteration at the replay-end comment and aborts the request', async () => {
      let aborted = false
      const requests: Array<{ url: URL; signal: AbortSignal }> = []
      const replaying: typeof fetch = async (input, init) => {
        requests.push({ url: new URL(String(input)), signal: init?.signal ?? new AbortController().signal })
        init?.signal?.addEventListener('abort', () => {
          aborted = true
        }, { once: true })
        return new Response(replayBody(), { status: 200 })
      }
      const events: Event[] = []
      for await (const event of connectEvents({
        baseUrl: 'http://test.local',
        token: 't',
        sessionId: 's_1',
        lastEventId: '0',
        stopAfterReplay: true,
        fetchImpl: replaying,
      })) {
        events.push(event)
      }
      expect(events.map((event) => event.seq)).toEqual([1])
      expect(aborted).toBe(true)
      // The abort must tear down the response stream (one request, closed).
      expect(requests[0]!.signal.aborted).toBe(true)
    })

    it('reports the boundary through onReplayEnd, and stays silent when the stream ends early', async () => {
      // The hydration guard keys on this call: a generator that ends because
      // the server closed early (or stalled) has NOT delivered the history.
      const encoder = new TextEncoder()
      const run = async (body: ReadableStream<Uint8Array>): Promise<{ seqs: number[]; ends: number }> => {
        let ends = 0
        const events: Event[] = []
        for await (const event of connectEvents({
          baseUrl: 'http://test.local',
          token: 't',
          sessionId: 's_1',
          lastEventId: '0',
          stopAfterReplay: true,
          onReplayEnd: () => {
            ends += 1
          },
          fetchImpl: async () => new Response(body, { status: 200 }),
        })) {
          events.push(event)
        }
        return { seqs: events.map((event) => event.seq), ends }
      }

      const complete = await run(replayBody())
      expect(complete.seqs).toEqual([1])
      expect(complete.ends).toBe(1)

      const cutShort = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: ' + deltaFrame(1, 'replayed') + '\n\n'))
          controller.close()
        },
      })
      const early = await run(cutShort)
      expect(early.seqs).toEqual([1])
      expect(early.ends).toBe(0)
    })

    it('never delivers frames that arrive after the boundary', async () => {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: ' + deltaFrame(1, 'replayed') + '\n\n: replay-end\n\ndata: ' + deltaFrame(2, 'live') + '\n\n'),
          )
        },
      })
      const oneShot: typeof fetch = async () => new Response(body, { status: 200 })
      const events: Event[] = []
      for await (const event of connectEvents({
        baseUrl: 'http://test.local',
        token: 't',
        lastEventId: '0',
        stopAfterReplay: true,
        fetchImpl: oneShot,
      })) {
        events.push(event)
      }
      expect(events.map((event) => event.seq)).toEqual([1])
    })

    it('ignores the boundary without the flag (default stream keeps going)', async () => {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: ' + deltaFrame(1, 'a') + '\n\n: replay-end\n\ndata: ' + deltaFrame(2, 'b') + '\n\n'),
          )
          controller.close()
        },
      })
      const oneShot: typeof fetch = async () => new Response(body, { status: 200 })
      const events: Event[] = []
      for await (const event of connectEvents({
        baseUrl: 'http://test.local',
        token: 't',
        fetchImpl: oneShot,
      })) {
        events.push(event)
      }
      expect(events.map((event) => event.seq)).toEqual([1, 2])
    })

    it('still honours an external abort while waiting for the boundary', async () => {
      const encoder = new TextEncoder()
      let streamController: ReadableStreamDefaultController<Uint8Array> | undefined
      const hanging: typeof fetch = async (_input, init) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller
            controller.enqueue(encoder.encode('data: ' + deltaFrame(1, 'a') + '\n\n'))
          },
        })
        init?.signal?.addEventListener('abort', () => streamController?.error(new Error('aborted')), {
          once: true,
        })
        return new Response(body, { status: 200 })
      }
      const controller = new AbortController()
      const events: Event[] = []
      for await (const event of connectEvents({
        baseUrl: 'http://test.local',
        token: 't',
        lastEventId: '0',
        stopAfterReplay: true,
        signal: controller.signal,
        fetchImpl: hanging,
      })) {
        events.push(event)
        controller.abort() // no boundary ever arrives; the caller gives up
      }
      expect(events.map((event) => event.seq)).toEqual([1])
    })
  })
})
