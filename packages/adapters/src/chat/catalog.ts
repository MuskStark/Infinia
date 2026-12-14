import { bundledModels } from '@cherrystudio/provider-registry/data/models'
import type { ModelConfig } from '@cherrystudio/provider-registry'

import type { ModelKind, ModelOverride } from '@infinia/v2-protocol'

/**
 * Model catalog (S-06 R8, plan §3.8): vendor-published context windows and
 * output caps; anything not listed uses the conservative defaults 32768/4096.
 * The shape matches the `ModelLimits`/`ModelCatalog` snapshot
 * `agent/src/context/budget.ts` injects (S-05: "ModelCatalog 来自 S-06 的目录").
 * Since 2026-12-03 改 the catalog is derived from the bundled
 * `@cherrystudio/provider-registry` data module (≈1000 models, parsed once at
 * import; no I/O beyond that package's own bundled data) instead of an inlined
 * snapshot file. Models without a usable context window are skipped; a model
 * with a window but no published output cap gets the conservative default.
 * 〔2026-12-04 补〕 R13 amendment: the registry's `capabilities` carry a
 * `reasoning` flag per model — exposed as the optional `reasoning` boolean
 * on the entry (absent when the registry declares no capabilities at all).
 * 〔2026-12-04 补，R25〕 the capabilities also carry the coarse kind layer of
 * the S-06 R25 chain (`embedding`/`rerank`/`image-generation`/`audio-*` →
 * `kind`, fixed priority, else absent = `chat`).
 */

/** One catalog entry; the agent-side `ModelLimits` plus the optional R13 flag. */
export interface ModelLimits {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutput: number
  /** R13 〔2026-12-04 补〕: the registry flags this model as reasoning-capable. */
  readonly reasoning?: boolean
  /** R25 〔2026-12-04 补〕: the coarse kind from the registry capabilities. */
  readonly kind?: ModelKind
}

/**
 * R25: registry capability → coarse kind. Fixed priority when several apply
 * (embedding > rerank > image > audio); no match → `undefined` (the `chat`
 * default lives at the consumer side of the override ?? catalog ?? chat chain).
 */
function kindOfCapabilities(capabilities: readonly string[] | undefined): ModelKind | undefined {
  const has = (capability: string): boolean => capabilities?.includes(capability) === true
  if (has('embedding')) return 'embedding'
  if (has('rerank')) return 'rerank'
  if (has('image-generation')) return 'image'
  if (has('audio-generation') || has('audio-recognition')) return 'audio'
  return undefined
}

/** Read-only catalog snapshot consumed by the context domain. */
export type ModelCatalog = readonly ModelLimits[]

/** §3.8 conservative defaults for models missing from the catalog. */
export const DEFAULT_CONTEXT_WINDOW = 32_768
export const DEFAULT_MAX_OUTPUT = 4_096

/** Registry model → catalog entry, or null when there is no usable window. */
function toModelLimits(model: ModelConfig): ModelLimits | null {
  const contextWindow = model.contextWindow
  if (typeof contextWindow !== 'number' || !Number.isInteger(contextWindow) || contextWindow <= 0) return null
  const maxOutput = model.maxOutputTokens
  const usableOutput = typeof maxOutput === 'number' && Number.isInteger(maxOutput) && maxOutput > 0
  const reasoning = model.capabilities?.includes('reasoning') === true
  const kind = kindOfCapabilities(model.capabilities)
  return {
    id: model.id,
    contextWindow,
    maxOutput: usableOutput ? maxOutput : DEFAULT_MAX_OUTPUT,
    // R13 〔2026-12-04 补〕: the flag rides along only when the registry
    // declares the capability; unknown stays absent, never false.
    ...(reasoning ? { reasoning: true } : {}),
    // R25 〔2026-12-04 补〕: the coarse kind only when a capability maps.
    ...(kind !== undefined ? { kind } : {}),
  }
}

/** The registry-derived catalog snapshot (built once at module load). */
const registryCatalog: ModelLimits[] = []
for (const model of bundledModels.models) {
  const limits = toModelLimits(model)
  if (limits !== null) registryCatalog.push(limits)
}

/** The registry-derived catalog snapshot (built once at module load). */
export const MODEL_CATALOG: ModelCatalog = registryCatalog

/** The shipped conservative defaults (R8). */
export const MODEL_CATALOG_DEFAULTS: { contextWindow: number; maxOutput: number } = {
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  maxOutput: DEFAULT_MAX_OUTPUT,
}

/**
 * R8: exact-id lookup, conservative defaults on a miss. The null-model case is
 * handled by `agent/src/context/budget.ts` `contextOf` (S-05).
 */
export function limitsFor(
  catalog: ModelCatalog,
  modelId: string,
): { contextWindow: number; maxOutput: number } {
  const entry = catalog.find((limits) => limits.id === modelId)
  if (entry !== undefined) return { contextWindow: entry.contextWindow, maxOutput: entry.maxOutput }
  return { contextWindow: DEFAULT_CONTEXT_WINDOW, maxOutput: DEFAULT_MAX_OUTPUT }
}

/** The concrete facts one model resolves to (S-06 R22〔2026-12-04 补〕, E49). */
export interface EffectiveModelFacts {
  readonly contextWindow: number
  readonly maxOutput: number
  readonly reasoning: boolean
}

/**
 * R22〔2026-12-04 补〕: the pure three-layer merge — the per-model override
 * wins, the bundled catalog entry is second, the conservative defaults third;
 * an explicit `reasoning: false` beats a `true` catalog flag. `displayName`,
 * `compat` and `reasoningEffort` are not facts: they stay on the override.
 * `MODEL_CATALOG` itself is unchanged — this composes on top of it.
 */
export function mergeModelOverride(
  catalogEntry: ModelLimits | undefined,
  override: ModelOverride | undefined,
): EffectiveModelFacts {
  return {
    contextWindow: override?.contextWindow ?? catalogEntry?.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
    maxOutput: override?.maxOutput ?? catalogEntry?.maxOutput ?? DEFAULT_MAX_OUTPUT,
    reasoning: override?.reasoning ?? (catalogEntry?.reasoning === true),
  }
}
