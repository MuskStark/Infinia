import type { ChatEvent } from '@infinia/v2-protocol'

import type { FetchLike } from './fetch-like.js'

/**
 * Test fixtures shared by the chat adapter tests (S-06 examples): scripted
 * fetch responses built from hand-written wire-format samples.
 */

export interface RecordedCall {
  readonly url: string
  readonly headers: Record<string, string>
  /** Absent for a GET (model listing); the request text otherwise. */
  readonly body: string | undefined
  readonly atMs: number
}

export interface ScriptedResponse {
  readonly status: number
  readonly headers?: Record<string, string>
  readonly body: string
}

/** A fetch that replays `responses` in order (last one repeats). */
export function scriptedFetch(
  responses: readonly ScriptedResponse[],
  nowMs: () => number = () => 0,
): { fetcher: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  let index = 0
  const fetcher: FetchLike = async (url, init) => {
    const script = responses[Math.min(index, responses.length - 1)] ?? {
      status: 500,
      body: 'no scripted response',
    }
    index += 1
    calls.push({ url, headers: init.headers, body: init.body, atMs: nowMs() })
    const responseInit: ResponseInit =
      script.headers !== undefined ? { status: script.status, headers: script.headers } : { status: script.status }
    return new Response(script.body, responseInit)
  }
  return { fetcher, calls }
}

/** Drain an event iterable into an array. */
export async function collectEvents(iterable: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const events: ChatEvent[] = []
  for await (const event of iterable) events.push(event)
  return events
}

/** Flush the promise/microtask chain (fake fetches, retry scheduling). */
export async function settle(rounds = 25): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

export const SSE = (frames: readonly string[]): string => frames.map((frame) => `data: ${frame}\n\n`).join('')
