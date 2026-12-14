import { describe, expect, it, vi } from 'vitest'

import { LazyRuntime } from './runtime.js'
import { QUIET_LOGGER, createStubClient } from './testing.js'

/**
 * Lazy runtime lifecycle tests (specs/computer 概念「运行时」): the first call
 * that needs the runtime starts it, concurrent first calls share one start,
 * `close()` is idempotent, and after an `onClosed` notification the next call
 * starts a fresh client.
 */

describe('LazyRuntime', () => {
  it('starts the client on first acquire and shares it afterwards', async () => {
    const { client } = createStubClient()
    const startClient = vi.fn(async () => client)
    const runtime = new LazyRuntime({ startClient, logger: QUIET_LOGGER })
    const first = await runtime.acquire()
    const second = await runtime.acquire()
    expect(startClient).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
  })

  it('concurrent first acquires share one start', async () => {
    const { client } = createStubClient()
    const startClient = vi.fn(async () => client)
    const runtime = new LazyRuntime({ startClient, logger: QUIET_LOGGER })
    const [a, b] = await Promise.all([runtime.acquire(), runtime.acquire()])
    expect(startClient).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
  })

  it('close() is idempotent and closes the started client once', async () => {
    const { client } = createStubClient()
    const runtime = new LazyRuntime({ startClient: async () => client, logger: QUIET_LOGGER })
    await runtime.acquire()
    await runtime.close()
    await runtime.close()
    expect(client.close).toHaveBeenCalledTimes(1)
  })

  it('close() before any acquire never starts a client', async () => {
    const { client } = createStubClient()
    const startClient = vi.fn(async () => client)
    const runtime = new LazyRuntime({ startClient, logger: QUIET_LOGGER })
    await runtime.close()
    expect(startClient).not.toHaveBeenCalled()
    expect(client.close).not.toHaveBeenCalled()
  })

  it('after the client reports closed the next acquire starts a fresh one', async () => {
    const first = createStubClient()
    const second = createStubClient()
    let starts = 0
    const startClient = vi.fn(async () => {
      starts += 1
      return starts === 1 ? first.client : second.client
    })
    const runtime = new LazyRuntime({ startClient, logger: QUIET_LOGGER })
    await runtime.acquire()
    first.emitClosed({ cleanup: 'complete' })
    const next = await runtime.acquire()
    expect(startClient).toHaveBeenCalledTimes(2)
    expect(next).toBe(second.client)
  })

  it('a failed start is retried by the next acquire', async () => {
    const { client } = createStubClient()
    let starts = 0
    const startClient = vi.fn(async () => {
      starts += 1
      if (starts === 1) throw new Error('runtime binary missing')
      return client
    })
    const runtime = new LazyRuntime({ startClient, logger: QUIET_LOGGER })
    await expect(runtime.acquire()).rejects.toThrow('runtime binary missing')
    await expect(runtime.acquire()).resolves.toBe(client)
    expect(startClient).toHaveBeenCalledTimes(2)
  })

  it('close() during an in-flight start closes the started client', async () => {
    const { client } = createStubClient()
    let release: ((value: typeof client) => void) | undefined
    const startClient = (): Promise<typeof client> =>
      new Promise((resolve) => {
        release = resolve
      })
    const runtime = new LazyRuntime({ startClient, logger: QUIET_LOGGER })
    const acquiring = runtime.acquire()
    const closing = runtime.close()
    release?.(client)
    await Promise.all([acquiring, closing])
    expect(client.close).toHaveBeenCalledTimes(1)
  })
})
