import { describe, expect, it } from 'vitest'

import { FakeStorePort } from '@infinia/v2-protocol'
import type { ChatEvent, ChatPort, ChatRequest, Clock } from '@infinia/v2-protocol'

import { ProviderService } from './service.js'
import { createProvider, frozen } from './testing.js'
import type { RecordedFactory } from './testing.js'
import type { ProviderConnection, ResolvedProviderConfig } from './factory.js'

/**
 * ProviderService.test's `{modelId}` branch (S-15 R50〔2026-12-05 补, card
 * C10〕; domain semantics S-06 R27/E61–E63): a body carrying `modelId`
 * probes exactly that model with one shortest chat request (prompt "ping",
 * small `maxOutputTokens`, no tools) under a 30 s per-request timeout —
 * the R24 listing probe and the no-body behaviour stay byte-identical.
 * Uses the same rig shapes as `testing.ts` (fake chat ports: ok, error,
 * timeout); no upstream code.
 */

const SECRET = 'sk-super-secret-1234'

interface SeenRequests {
  requests: ChatRequest[]
  signals: AbortSignal[]
}

/** A recording chat port: captures requests + signals, yields `pong` + finish. */
function recordingOkPort(seen: SeenRequests): ChatPort {
  return {
    async *stream(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
      seen.requests.push(request)
      if (signal !== undefined) seen.signals.push(signal)
      yield { type: 'text.delta', delta: 'pong' }
      yield { type: 'finish', reason: 'stop' }
    },
  }
}

/** A port that hangs until its signal aborts, then throws (timeout rig). */
function hangingPort(observe?: (signal: AbortSignal) => void): ChatPort {
  return {
    async *stream(_request: ChatRequest, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
      if (signal === undefined) throw new Error('the probe must pass a signal')
      observe?.(signal)
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve()
        else signal.addEventListener('abort', () => resolve(), { once: true })
      })
      throw new Error('stream aborted')
    },
  }
}

/** A clock whose armed timeout fires only when the test pulls the trigger. */
function deferredTimeoutClock(): { clock: Clock; fire(): void; cancelWasCalled(): boolean } {
  let armed: (() => void) | null = null
  let cancelCalled = false
  const clock: Clock = {
    now: () => 0,
    setTimeout: (fn) => {
      armed = fn
      return {
        cancel: () => {
          cancelCalled = true
          armed = null
        },
      }
    },
    clearTimeout: () => undefined,
  }
  return {
    clock,
    fire: () => {
      armed?.()
    },
    cancelWasCalled: () => cancelCalled,
  }
}

/** A provider world whose chat factory records configs and probe requests. */
function recordingWorld(): { service: ProviderService; factory: RecordedFactory; seen: SeenRequests } {
  const seen: SeenRequests = { requests: [], signals: [] }
  const configs: ResolvedProviderConfig[] = []
  const connections: ProviderConnection[] = []
  const factory: RecordedFactory = {
    configs,
    connections,
    create: (config) => {
      configs.push(config)
      return recordingOkPort(seen)
    },
  }
  const store = new FakeStorePort()
  const service = new ProviderService({ store, clock: { now: () => 1_000, setTimeout: () => ({ cancel: () => undefined }), clearTimeout: () => undefined }, chatFactory: factory })
  return { service, factory, seen }
}

/** Microtask drain until `until` holds (bounded, deterministic). */
async function drainUntil(until: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !until(); i += 1) await Promise.resolve()
}

describe('ProviderService.test with a modelId (S-15 R50, S-06 R27)', () => {
  it('probes exactly the given model with the shortest chat request and answers ok + modelId (E61)', async () => {
    const { service, factory, seen } = recordingWorld()
    await createProvider(service)
    const result = await service.test('p_1', { modelId: 'vendor-chat' })
    expect(result).toMatchObject({ ok: true, latencyMs: 0, modelId: 'vendor-chat' })
    expect(result.error).toBeUndefined()
    // The port was built for THIS model; no listing probe ran first.
    expect(factory.configs.map((config) => config.model)).toEqual(['vendor-chat'])
    expect(factory.connections).toEqual([])
    // The probe request: prompt "ping", small maxOutputTokens, no tools.
    expect(seen.requests).toHaveLength(1)
    const request = seen.requests[0]!
    expect(request.maxOutputTokens).toBe(16)
    expect(request.tools).toBeUndefined()
    expect(request.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'ping' }] }])
    expect(seen.signals).toHaveLength(1)
    expect(seen.signals[0]?.aborted).toBe(false)
  })

  it('skips the listing probe even when the provider never synced a model (E61, R27 over R24)', async () => {
    // With a listing capability and an empty stored list the no-body test
    // takes the R24 listing path; the modelId branch must not.
    const seen: SeenRequests = { requests: [], signals: [] }
    const configs: ResolvedProviderConfig[] = []
    const connections: ProviderConnection[] = []
    const factory: RecordedFactory = {
      configs,
      connections,
      create: (config) => {
        configs.push(config)
        return recordingOkPort(seen)
      },
      listModels: async () => [{ id: 'listed-model' }],
    }
    const store = new FakeStorePort()
    const service = new ProviderService({ store, clock: { now: () => 0, setTimeout: () => ({ cancel: () => undefined }), clearTimeout: () => undefined }, chatFactory: factory })
    await createProvider(service)
    const result = await service.test('p_1', { modelId: 'vendor-chat' })
    expect(result.ok).toBe(true)
    expect(result.modelId).toBe('vendor-chat')
    expect(connections).toEqual([])
    expect(configs.map((config) => config.model)).toEqual(['vendor-chat'])
  })

  it('maps a failing probe to ok:false with the classified code, key redacted (E62)', async () => {
    const { service, factory } = recordingWorld()
    await createProvider(service)
    // Swap in a failing port for the probe.
    factory.create = () => ({
      async *stream(): AsyncGenerator<ChatEvent> {
        throw Object.assign(new Error(`Incorrect API key provided: ${SECRET}`), {
          code: 'UPSTREAM_AUTH_FAILED',
        })
      },
    })
    const result = await service.test('p_1', { modelId: 'vendor-chat' })
    expect(result.ok).toBe(false)
    expect(result.modelId).toBe('vendor-chat')
    expect(result.error?.code).toBe('UPSTREAM_AUTH_FAILED')
    expect(result.error?.message).not.toContain(SECRET)
    expect(frozen(result)).not.toContain(SECRET)
  })

  it('answers ok:false with UPSTREAM_PROVIDER_FAILED and a timeout message after 30 s (E62)', async () => {
    const { clock, fire, cancelWasCalled } = deferredTimeoutClock()
    let seenSignal: AbortSignal | undefined
    const configs: ResolvedProviderConfig[] = []
    const factory: RecordedFactory = {
      configs,
      connections: [],
      create: (config) => {
        configs.push(config)
        return hangingPort((signal) => {
          seenSignal = signal
        })
      },
    }
    const store = new FakeStorePort()
    const service = new ProviderService({ store, clock, chatFactory: factory })
    await createProvider(service)
    const pending = service.test('p_1', { modelId: 'vendor-chat' })
    await drainUntil(() => seenSignal !== undefined)
    fire() // the 30 s watchdog expires → derived signal aborts
    const result = await pending
    expect(seenSignal?.aborted).toBe(true)
    expect(result.ok).toBe(false)
    expect(result.modelId).toBe('vendor-chat')
    expect(result.error?.code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect(result.error?.message).toContain('timed out')
    // The watchdog disarmed itself in the finally block.
    expect(cancelWasCalled()).toBe(true)
  })

  it('keeps the R48 short-circuits ahead of the probe (E63)', async () => {
    const { service, factory } = recordingWorld()
    await createProvider(service)
    await service.update('p_1', { enabled: false })
    const disabled = await service.test('p_1', { modelId: 'vendor-chat' })
    expect(disabled).toEqual({
      ok: false,
      error: { code: 'PROVIDER_DISABLED', message: "provider 'p_1' is disabled" },
    })
    expect(factory.configs).toEqual([])

    const keylessConfigs: ResolvedProviderConfig[] = []
    const keylessFactory: RecordedFactory = {
      configs: keylessConfigs,
      connections: [],
      create: (config) => {
        keylessConfigs.push(config)
        return recordingOkPort({ requests: [], signals: [] })
      },
    }
    const keylessStore = new FakeStorePort()
    const keylessService = new ProviderService({
      store: keylessStore,
      clock: { now: () => 0, setTimeout: () => ({ cancel: () => undefined }), clearTimeout: () => undefined },
      chatFactory: keylessFactory,
    })
    await createProvider(keylessService, { apiKey: undefined })
    const noKey = await keylessService.test('p_1', { modelId: 'vendor-chat' })
    expect(noKey.ok).toBe(false)
    expect(noKey.error?.code).toBe('UPSTREAM_AUTH_FAILED')
    expect(keylessConfigs).toEqual([])
  })

  it('validates the body strictly (E63): bad type and unknown fields are INVALID_BODY', async () => {
    const { service } = recordingWorld()
    await createProvider(service)
    await expect(service.test('p_1', { modelId: 42 })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'modelId',
    })
    await expect(service.test('p_1', { modelId: 'm', surprise: 1 })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'surprise',
    })
  })

  it('a missing body keeps the pre-R50 behaviour byte-identical (no modelId in the answer)', async () => {
    const { service } = recordingWorld()
    await createProvider(service)
    const result = await service.test('p_1')
    expect(result.ok).toBe(true)
    expect(result.modelId).toBeUndefined()
    expect(frozen(result)).not.toContain('modelId')
    // Same for an explicit `{}` body.
    const empty = await service.test('p_1', {})
    expect(empty.modelId).toBeUndefined()
  })
})
