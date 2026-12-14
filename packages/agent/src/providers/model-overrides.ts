import type { ChatCompatRule, ModelKind, ModelOverride, ReasoningEffort } from '@infinia/v2-protocol'

import { contextOf } from '../context/index.js'
import type { ModelCatalog } from '../context/index.js'

/**
 * Per-model overrides — the first slice of the provider/model config rule
 * chain (S-06 R22〔2026-12-04 补〕; HTTP contract S-15 R43). Effective model
 * facts = override ?? bundled catalog ?? conservative defaults, resolved by
 * these pure functions — never by a modelId branch in business code (design
 * principle from ZCode's provider refactor: built-in facts plus sparse
 * personal overrides compose into one effective config; only the principle is
 * referenced, no code, see `third_party/port-manifest.json`).
 */

/** Anything carrying the sparse override map (a stored record or a view). */
export interface ProviderOverrides {
  /** `| undefined` mirrors the zod-inferred records (`exactOptionalPropertyTypes`). */
  models?: Record<string, ModelOverride> | undefined
}

/** The effective model facts plus the provider-side request defaults. */
export interface EffectiveModel {
  contextWindow: number
  maxOutput: number
  reasoning: boolean
  /** Default effort for sessions on this model; absent = unset (R22). */
  reasoningEffort?: ReasoningEffort
  /** The override's compat rules in order; empty when none (R21/R22). */
  compat: ChatCompatRule[]
  /** R25 〔2026-12-04 补〕: override ?? catalog kind ?? `chat`. */
  kind: ModelKind
}

/**
 * The three concrete facts (R43 summary shape): override field ?? catalog
 * entry ?? conservative default; an explicit `reasoning: false` beats a
 * `true` catalog flag.
 */
export function effectiveModelFacts(
  catalog: ModelCatalog,
  modelId: string,
  override: ModelOverride | undefined,
): { contextWindow: number; maxOutput: number; reasoning: boolean } {
  const limits = contextOf(modelId, catalog)
  const entry = catalog.find((candidate) => candidate.id === modelId)
  return {
    contextWindow: override?.contextWindow ?? limits.contextWindow,
    maxOutput: override?.maxOutput ?? limits.maxOutput,
    reasoning: override?.reasoning ?? (entry?.reasoning === true),
  }
}

/**
 * S-06 R25〔2026-12-04 补〕 (E58): the effective coarse kind — the override's
 * `kind` wins, the catalog's derived capability kind is second, `chat` last.
 * Pure like the fact merge; no modelId branches at call sites.
 */
export function effectiveKind(catalog: ModelCatalog, modelId: string, override: ModelOverride | undefined): ModelKind {
  return override?.kind ?? catalog.find((candidate) => candidate.id === modelId)?.kind ?? 'chat'
}

/**
 * The full effective model for one provider record: facts plus the default
 * effort and the compat rules of that model's override (copies — callers may
 * mutate the result without touching the stored record).
 */
export function effectiveModel(
  catalog: ModelCatalog,
  modelId: string,
  provider: ProviderOverrides,
): EffectiveModel {
  const override = provider.models?.[modelId]
  return {
    ...effectiveModelFacts(catalog, modelId, override),
    ...(override?.reasoningEffort !== undefined ? { reasoningEffort: override.reasoningEffort } : {}),
    compat: [...(override?.compat ?? [])],
    kind: effectiveKind(catalog, modelId, override),
  }
}

/** The override's compat rules for a model, `[]` when the model has none. */
export function resolveCompatFor(provider: ProviderOverrides, modelId: string): ChatCompatRule[] {
  return [...(provider.models?.[modelId]?.compat ?? [])]
}

/** The override's default effort for a model, `undefined` when unset. */
export function modelDefaultEffort(provider: ProviderOverrides, modelId: string): ReasoningEffort | undefined {
  return provider.models?.[modelId]?.reasoningEffort
}

/** The R43 summary: concrete facts for exactly the overridden ids. */
export function effectiveModelsOf(
  catalog: ModelCatalog,
  provider: ProviderOverrides,
): Record<string, { contextWindow: number; maxOutput: number; reasoning: boolean }> {
  const summary: Record<string, { contextWindow: number; maxOutput: number; reasoning: boolean }> = {}
  for (const modelId of Object.keys(provider.models ?? {})) {
    summary[modelId] = effectiveModelFacts(catalog, modelId, provider.models?.[modelId])
  }
  return summary
}
