import type { ChatPort, ProviderType } from '@infinia/v2-protocol'

import type { ModelCatalog } from '../context/index.js'

/**
 * The seam between the provider configuration service and the I/O world
 * (card: 模型调用经 ChatPort, 边界门禁禁 I/O). The composition root builds it
 * over `adapters.createChatPort`; the core only sees this interface.
 */

/** One provider's connection settings without a specific model. */
export interface ProviderConnection {
  providerType: ProviderType
  baseUrl?: string
  apiKey: string
  /**
   * S-06 R25〔2026-12-04 补〕 (HTTP contract S-15 R48): the provider's custom
   * request headers — the adapters merge them into every upstream request
   * (never over `Authorization`/`Content-Type`, never logged).
   */
  extraHeaders?: Record<string, string>
}

/** One provider's connection settings with the secret and model resolved. */
export interface ResolvedProviderConfig extends ProviderConnection {
  model: string
}

/** One model as an upstream listing returns it. */
export interface ProviderModelListing {
  id: string
  /** Display name; defaults to the id when the upstream has none. */
  label?: string
}

/**
 * Chat factory plus optional capabilities. `create` mirrors the adapters'
 * `createChatPort(config, deps)` shape (dependencies pre-bound by the caller).
 * `listModels` is the upstream listing capability — the current adapters'
 * `ChatPort` has no `listModels`, so sync falls back to the static catalog
 * (`catalog`, the same `ModelLimits[]` snapshot the context domain injects)
 * filtered per provider type (card: 同步暂为「从 MODEL_CATALOG 里按
 * providerType 过滤」并标明 — this is that marked fallback).
 */
export interface ProviderChatFactory {
  /** Build a ChatPort for one resolved provider configuration. */
  create(config: ResolvedProviderConfig): ChatPort
  /** Upstream model listing; absent → catalog fallback in `syncModels`. */
  listModels?(connection: ProviderConnection, signal: AbortSignal): Promise<readonly ProviderModelListing[]>
  /** Static vendor catalog backing the fallback (defaults to empty → defaults). */
  catalog?: ModelCatalog
}

/**
 * Conservative heuristic of the catalog fallback: the shipped snapshot
 * transcribes vendor model ids (`gpt-*`/`o3`/`o4-*`, `claude-*`, `gemini-*`),
 * and this maps id shapes to the provider type that serves them. Ids matching
 * no shape are dropped from the fallback list.
 */
const CATALOG_ID_SHAPES: Record<ProviderType, readonly string[]> = {
  'openai-compatible': ['gpt-', 'o3', 'o4'],
  anthropic: ['claude-'],
  gemini: ['gemini-'],
}

/** The catalog entries whose id shape matches `providerType` (marked fallback). */
export function catalogForType(catalog: ModelCatalog, providerType: ProviderType): ModelCatalog {
  const shapes = CATALOG_ID_SHAPES[providerType]
  return catalog.filter((limits) => shapes.some((shape) => limits.id.startsWith(shape)))
}
