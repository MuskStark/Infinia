// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: adapted subset — concurrency saturation and slot-reuse, per-model result identity under out-of-order completion, error outcome mapping, and abort stopping launches while cancelling in-flight probes; the logger-summary assertions and per-key fixtures were dropped (no logger, single key).
import { describe, expect, it, vi } from 'vitest'

import { runModelChecks } from './runner.js'
import type { ModelCheckProbeOutcome } from './runner.js'

/**
 * The pure model-check runner (specs/web R69, card C10; adapted from Cherry
 * Studio `ProviderSettings/ModelList/__tests__/checkModelsHealth.test.ts`
 * (AGPL-3.0), single-key path: the per-key credential logic is dropped and
 * the pool is a fixed concurrency of 3). Covers concurrency, per-model
 * result identity under out-of-order completion, and cancellation.
 */

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function ok(latencyMs = 10): ModelCheckProbeOutcome {
  return { status: 'ok', latencyMs }
}

function failed(errorText: string): ModelCheckProbeOutcome {
  return { status: 'error', errorText }
}

describe('runModelChecks (R69, card C10)', () => {
  it('keeps at most 3 probes in flight and launches the 4th as a slot frees (concurrency 3)', async () => {
    const pending = [deferred<ModelCheckProbeOutcome>(), deferred<ModelCheckProbeOutcome>(), deferred<ModelCheckProbeOutcome>(), deferred<ModelCheckProbeOutcome>()]
    let started = 0
    const probe = vi.fn((_modelId: string, _signal: AbortSignal) => {
      const current = pending[started]!
      started += 1
      return current.promise
    })
    const run = runModelChecks({
      modelIds: ['m-a', 'm-b', 'm-c', 'm-d'],
      probe,
      signal: new AbortController().signal,
      onResult: () => {},
    })
    // The pool saturates at 3.
    await Promise.resolve()
    await Promise.resolve()
    expect(probe).toHaveBeenCalledTimes(3)
    pending[0]!.resolve(ok(1))
    await Promise.resolve()
    await Promise.resolve()
    expect(probe).toHaveBeenCalledTimes(4)
    pending[1]!.resolve(ok(2))
    pending[2]!.resolve(ok(3))
    pending[3]!.resolve(ok(4))
    await run
    expect(probe).toHaveBeenCalledTimes(4)
  })

  it('reports each result under its own model id regardless of completion order', async () => {
    const first = deferred<ModelCheckProbeOutcome>()
    const second = deferred<ModelCheckProbeOutcome>()
    const results: Array<{ modelId: string; outcome: ModelCheckProbeOutcome }> = []
    const probe = vi.fn((modelId: string) => (modelId === 'm-a' ? first.promise : second.promise))
    const run = runModelChecks({
      modelIds: ['m-a', 'm-b'],
      probe,
      signal: new AbortController().signal,
      onResult: (modelId, outcome) => {
        results.push({ modelId, outcome })
      },
    })
    // m-b finishes first; its result still lands on m-b.
    second.resolve(ok(20))
    first.resolve(ok(10))
    await run
    expect(results.map((entry) => entry.modelId).sort()).toEqual(['m-a', 'm-b'])
    const byId = new Map(results.map((entry) => [entry.modelId, entry.outcome]))
    expect(byId.get('m-a')).toEqual({ status: 'ok', latencyMs: 10 })
    expect(byId.get('m-b')).toEqual({ status: 'ok', latencyMs: 20 })
  })

  it('maps probe failures to error outcomes with the given text', async () => {
    const outcomes = await runAndCollect(['m-a', 'm-b'], async (modelId) =>
      modelId === 'm-a' ? ok(7) : failed('Incorrect API key provided'),
    )
    expect(outcomes.get('m-a')).toEqual({ status: 'ok', latencyMs: 7 })
    expect(outcomes.get('m-b')).toEqual({ status: 'error', errorText: 'Incorrect API key provided' })
  })

  it('aborts in-flight probes and stops launching when the signal fires (cancel)', async () => {
    const controller = new AbortController()
    const first = deferred<ModelCheckProbeOutcome>()
    const seenSignals: AbortSignal[] = []
    const started: string[] = []
    const reported: string[] = []
    const probe = vi.fn((modelId: string, signal: AbortSignal) => {
      seenSignals.push(signal)
      started.push(modelId)
      return modelId === 'm-a' ? first.promise : Promise.resolve(ok())
    })
    const run = runModelChecks({
      modelIds: ['m-a', 'm-b', 'm-c', 'm-d'],
      probe,
      signal: controller.signal,
      onResult: (modelId) => {
        reported.push(modelId)
      },
    })
    await vi.waitFor(() => expect(started).toHaveLength(3))
    controller.abort()
    first.resolve(ok(5)) // a late result after the abort must not surface
    await run
    // Only the initial 3 ever launched; none of the late models started.
    expect(started).toEqual(['m-a', 'm-b', 'm-c'])
    // The cancelled model never published a result.
    expect(reported).not.toContain('m-a')
    // The in-flight probes were cancelled through their own signal.
    expect(seenSignals.every((signal) => signal.aborted)).toBe(true)
  })
})

/** Runner convenience: collects onResult outcomes keyed by model id. */
async function runAndCollect(
  modelIds: readonly string[],
  probe: (modelId: string, signal: AbortSignal) => Promise<ModelCheckProbeOutcome>,
): Promise<Map<string, ModelCheckProbeOutcome>> {
  const outcomes = new Map<string, ModelCheckProbeOutcome>()
  await runModelChecks({
    modelIds,
    probe,
    signal: new AbortController().signal,
    onResult: (modelId, outcome) => {
      outcomes.set(modelId, outcome)
    },
  })
  return outcomes
}
