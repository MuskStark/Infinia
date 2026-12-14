// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/checkModelsHealth.ts` — the pure runner with
// the per-key credential array logic dropped (single-key, R59): a bounded
// worker pool replaces the all-or-nothing `Promise.all`/sequential switch
// (fixed concurrency 3, specs/web R69), each probe rides its own AbortSignal
// so cancellation stops launching and abandons in-flight probes, and results
// are reported per model id the moment they land (order-independent).
import type { ModelHealthView } from './types.js'

/** The outcome of one probe, already mapped to its view (status included). */
export type ModelCheckProbeOutcome = ModelHealthView

export interface RunModelChecksArgs {
  /** Model ids to probe, in launch order. */
  modelIds: readonly string[]
  /** One probe; failures are values (`errorText`), not thrown errors. */
  probe(modelId: string, signal: AbortSignal): Promise<ModelCheckProbeOutcome>
  /** Cancelling stops the pool and abandons the in-flight probes. */
  signal: AbortSignal
  /** Max probes in flight; defaults to 3 (specs/web R69). */
  concurrency?: number
  /** Called when a model's probe launches (the `checking` flip). */
  onStart?(modelId: string): void
  /** Called per finished probe; never after the signal aborted. */
  onResult(modelId: string, outcome: ModelCheckProbeOutcome): void
}

/**
 * Runs the model checks through a bounded worker pool (R69: concurrency 3,
 * adapted from Cherry Studio `checkModelsHealth.ts`). Each model launches as
 * a slot frees; a result reports under its own model id the moment it lands,
 * whatever the completion order. On abort no further probe launches, the
 * in-flight probes are abandoned (their results are never published) and the
 * promise resolves quietly — cancellation is cooperation, not an error.
 */
export async function runModelChecks(args: RunModelChecksArgs): Promise<void> {
  const { modelIds, probe, signal, onStart, onResult } = args
  const concurrency = Math.max(1, Math.min(args.concurrency ?? 3, modelIds.length))
  let next = 0

  const launch = async (modelId: string): Promise<void> => {
    if (signal.aborted) return
    onStart?.(modelId)
    const outcome = await probe(modelId, signal)
    // A probe that settled after the cancel is abandoned, not published.
    if (!signal.aborted) onResult(modelId, outcome)
  }

  const workers = Array.from({ length: concurrency }, async () => {
    for (;;) {
      if (signal.aborted) return
      const index = next
      next += 1
      const modelId = modelIds[index]
      if (modelId === undefined) return
      await launch(modelId)
    }
  })
  await Promise.all(workers)
}
