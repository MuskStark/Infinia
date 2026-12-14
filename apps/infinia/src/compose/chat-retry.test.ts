import { DEFAULT_RETRY_SETTINGS, type ChatEvent, type ChatPort, type RetrySettings } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { createForwardingChatPort, createNoModelChatPort, retryDepsOf } from './chat.js'

// specs/settings R38 (card 灰色设置〔2026-12-13 补〕): the retry card's
// transport projection and the 回退模型 re-stream.

describe('retryDepsOf (R38)', () => {
  it('collapses to one attempt while the master switch is off', () => {
    expect(retryDepsOf({ ...DEFAULT_RETRY_SETTINGS, enabled: false })).toEqual({ maxAttempts: 1 })
  })

  it('derives attempts = maxRetries+1 and pins the delay when backoff is off', () => {
    expect(retryDepsOf({ ...DEFAULT_RETRY_SETTINGS, enabled: true, maxRetries: 5, exponentialBackoff: true })).toEqual({
      maxAttempts: 6,
    })
    const fixed = retryDepsOf({ ...DEFAULT_RETRY_SETTINGS, enabled: true, maxRetries: 2, exponentialBackoff: false })
    expect(fixed.maxAttempts).toBe(3)
    expect(fixed.baseDelayMs).toBe(1000)
    expect(fixed.maxDelayMs).toBe(1000)
  })
})

describe('createForwardingChatPort fallback (R38)', () => {
  const request = { sessionId: 's_1', text: 'hi' } as unknown as Parameters<ChatPort['stream']>[0]

  function portWith(events: ChatEvent[], error?: Error): ChatPort {
    return {
      // eslint-disable-next-line
      stream: async function* () {
        for (const event of events) yield event
        if (error !== undefined) throw error
      } as ChatPort['stream'],
    }
  }

  void createNoModelChatPort
  void request

  it('re-streams once from the fallback model when the primary fails pre-yield', async () => {
    const fail = new Error('provider exploded')
    const primaryEvents: ChatEvent[] = []
    let fallbackStarted = false
    const providers = {
      resolveChat: async (modelId: string | null) => {
        if (modelId === 'm-fallback') {
          fallbackStarted = true
          return { modelId, providerId: 'p2', compat: [], port: portWith([{ type: 'finish', reason: 'stop' } as ChatEvent]) }
        }
        return { modelId: modelId ?? 'm-primary', providerId: 'p1', compat: [], port: {
          stream: async function* () {
            void primaryEvents
            throw fail
          } as ChatPort['stream'],
        } }
      },
    } as never
    const port = createForwardingChatPort(providers, () => 'm-primary', { fallbackModel: () => 'm-fallback' })
    const out: ChatEvent[] = []
    for await (const event of port.stream(request, new AbortController().signal)) out.push(event)
    expect(fallbackStarted).toBe(true)
    expect(out).toEqual([{ type: 'finish', reason: 'stop' }])
  })

  it('propagates the primary error when the fallback is unset', async () => {
    const fail = new Error('provider exploded')
    const providers = {
      resolveChat: async () => ({ modelId: 'm-primary', providerId: 'p1', compat: [], port: {
        stream: async function* () {
          throw fail
        } as ChatPort['stream'],
      } }),
    } as never
    const port = createForwardingChatPort(providers, () => 'm-primary')
    await expect(async () => {
      for await (const event of port.stream(request, new AbortController().signal)) void event
    }).rejects.toBe(fail)
  })
})
