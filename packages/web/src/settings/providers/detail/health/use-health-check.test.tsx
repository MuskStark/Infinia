// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: adapted single-key subset — status transitions (unchecked → checking → ok/error), the probe route body contract, out-of-order batch updates with live progress, stop keeping finished results while unresolved rows revert, abort-restart on a new run, and state-only (non-persisted) results; the credential-mock plumbing, skip fixtures and toast/cache assertions were dropped.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '@infinia/v2-client'
import type { TestResult } from '@infinia/v2-protocol'

import { useModelHealthCheck } from './use-health-check.js'

/**
 * The model health-check hook (specs/web R69, card C10; adapted subset of
 * Cherry Studio `useHealthCheck.test.tsx` (AGPL-3.0), single-key path):
 * status transitions (unchecked → checking → ok/error), the shared probe
 * route bodies, stop keeping finished results while unresolved rows revert,
 * and results living in component state only (no persistence layer).
 */

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface RecordedProbe {
  modelId?: string | undefined
  signal?: AbortSignal | undefined
}

/**
 * A fake Api whose test route parks each probe on a manual promise; the
 * client method's contract is the PARSED `TestResult`, so that is what the
 * slots resolve with. Like a real fetch, a parked slot rejects when its
 * signal aborts.
 */
function deferredTestApi(): { api: Api; probes: Array<Deferred<TestResult> & { request: RecordedProbe }> } {
  const probes: Array<Deferred<TestResult> & { request: RecordedProbe }> = []
  const testProvider = vi.fn(
    (_providerId: string, body: { modelId?: string }, options: { signal?: AbortSignal }) => {
      const slot = deferred<TestResult>() as Deferred<TestResult> & { request: RecordedProbe }
      slot.request = { modelId: body?.modelId, signal: options?.signal }
      probes.push(slot)
      options?.signal?.addEventListener(
        'abort',
        () => {
          slot.reject(new DOMException('The operation was aborted.', 'AbortError'))
        },
        { once: true },
      )
      return slot.promise
    },
  )
  const api = { providers: { testProvider } } as unknown as Api
  return { api, probes }
}

const LONG_MESSAGE = 'x'.repeat(310) + ' tail'

afterEach(cleanup)

describe('useModelHealthCheck (R69, card C10)', () => {
  it('runs a single check through the {modelId} route and transitions unchecked → checking → ok', async () => {
    const { api, probes } = deferredTestApi()
    const { result } = renderHook(() => useModelHealthCheck('p_1', api))
    expect(result.current.resultOf('m-a')).toBeUndefined()

    act(() => {
      result.current.checkOne('m-a')
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.resultOf('m-a')?.status).toBe('checking')
    expect(result.current.isRunning).toBe(true)
    // The route body is exactly `{modelId}` and the signal rides along.
    expect(probes[0]?.request.modelId).toBe('m-a')
    expect(probes[0]?.request.signal).toBeInstanceOf(AbortSignal)

    await act(async () => {
      probes[0]!.resolve({ ok: true, latencyMs: 12, modelId: 'm-a' })
    })
    expect(result.current.resultOf('m-a')).toEqual({ status: 'ok', latencyMs: 12 })
    expect(result.current.isRunning).toBe(false)
    expect(result.current.progress).toEqual({ done: 1, total: 1 })
  })

  it('stores a failed probe as the truncated error text (300 chars)', async () => {
    const { api, probes } = deferredTestApi()
    const { result } = renderHook(() => useModelHealthCheck('p_1', api))
    result.current.checkOne('m-a')
    await act(async () => {
      await Promise.resolve()
    })
    await act(async () => {
      probes[0]!.resolve({
        ok: false,
        modelId: 'm-a',
        error: { code: 'UPSTREAM_AUTH_FAILED', message: LONG_MESSAGE },
      })
    })
    const view = result.current.resultOf('m-a')
    expect(view?.status).toBe('error')
    expect(view?.errorText).toHaveLength(300)
    expect(view?.errorText?.endsWith('xxx')).toBe(true)
  })

  it('marks all targets checking at once and updates rows as results land out of order (checkAll)', async () => {
    const { api, probes } = deferredTestApi()
    const { result } = renderHook(() => useModelHealthCheck('p_1', api))
    result.current.checkAll(['m-a', 'm-b', 'm-c'])
    await act(async () => {
      await Promise.resolve()
    })
    for (const id of ['m-a', 'm-b', 'm-c']) {
      expect(result.current.resultOf(id)?.status).toBe('checking')
    }
    expect(result.current.progress).toEqual({ done: 0, total: 3 })
    // Concurrency 3: all three probes are parked on the fake route at once.
    expect(probes).toHaveLength(3)
    expect(probes.map((probe) => probe.request.modelId).sort()).toEqual(['m-a', 'm-b', 'm-c'])

    await act(async () => {
      probes[1]!.resolve({ ok: true, latencyMs: 20, modelId: 'm-b' })
    })
    expect(result.current.resultOf('m-b')).toEqual({ status: 'ok', latencyMs: 20 })
    expect(result.current.resultOf('m-a')?.status).toBe('checking')
    expect(result.current.progress).toEqual({ done: 1, total: 3 })

    await act(async () => {
      probes[0]!.resolve({ ok: true, latencyMs: 10, modelId: 'm-a' })
      probes[2]!.resolve({ ok: false, modelId: 'm-c', error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'boom' } })
    })
    expect(result.current.progress).toEqual({ done: 3, total: 3 })
    expect(result.current.resultOf('m-c')).toEqual({ status: 'error', errorText: 'boom' })
    expect(result.current.isRunning).toBe(false)
  })

  it('stop keeps finished results and reverts unresolved rows to their pre-run state (E145)', async () => {
    const { api, probes } = deferredTestApi()
    const { result } = renderHook(() => useModelHealthCheck('p_1', api))
    // m-a has a previous ok result that a new run would overwrite.
    result.current.checkOne('m-a')
    await act(async () => {
      await Promise.resolve()
    })
    await act(async () => {
      probes[0]!.resolve({ ok: true, latencyMs: 5, modelId: 'm-a' })
    })
    expect(result.current.resultOf('m-a')).toEqual({ status: 'ok', latencyMs: 5 })

    result.current.checkAll(['m-a', 'm-b'])
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.resultOf('m-a')?.status).toBe('checking')
    expect(result.current.resultOf('m-b')?.status).toBe('checking')

    // probes[1] = m-a (run 2), probes[2] = m-b. m-b finishes before the stop.
    await act(async () => {
      probes[2]!.resolve({ ok: true, latencyMs: 20, modelId: 'm-b' })
    })
    result.current.stop()
    await act(async () => {
      await Promise.resolve()
    })
    // Finished rows keep their result; unresolved m-a reverts to its pre-run ok.
    expect(result.current.resultOf('m-b')).toEqual({ status: 'ok', latencyMs: 20 })
    expect(result.current.resultOf('m-a')).toEqual({ status: 'ok', latencyMs: 5 })
    expect(result.current.isRunning).toBe(false)
    // The in-flight probe was aborted through its signal.
    expect(probes[1]?.request.signal?.aborted).toBe(true)
  })

  it('starts a new check by aborting the in-flight run (abort-restart)', async () => {
    const { api, probes } = deferredTestApi()
    const { result } = renderHook(() => useModelHealthCheck('p_1', api))
    result.current.checkAll(['m-a', 'm-b', 'm-c'])
    await act(async () => {
      await Promise.resolve()
    })
    result.current.checkOne('m-d')
    await act(async () => {
      await Promise.resolve()
    })
    // The first run's parked probes were cancelled.
    expect(probes[0]?.request.signal?.aborted).toBe(true)
    expect(probes[1]?.request.signal?.aborted).toBe(true)
    expect(result.current.resultOf('m-d')?.status).toBe('checking')
    expect(result.current.isRunning).toBe(true)
  })

  it('renders unchecked (undefined) for never-checked models and survives re-renders', async () => {
    const { api } = deferredTestApi()
    const { result, rerender } = renderHook(() => useModelHealthCheck('p_1', api))
    rerender()
    expect(result.current.resultOf('m-z')).toBeUndefined()
    expect(result.current.isRunning).toBe(false)
  })
})
