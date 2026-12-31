import type { ChatPort, ProviderType } from '@infinia/v2-protocol'

import { createAiSdkChatPort, type AiSdkPortConfig } from './ai-sdk-port.js'
import { listProviderModels, type ListedModel, type ListModelsConnection } from './list-models.js'

/**
 * Chat adapter entry (S-06 接口, R2.2; 2026-12-03 改): every provider type is
 * served by the AI SDK transport — the hand-written per-vendor wire modules
 * are gone. Configuration CRUD routes belong to the host routing card; this
 * module only builds ports.
 */

export interface ChatPortConfig {
  providerType: ProviderType
  baseUrl?: string
  apiKey: string
  model: string
  /** S-06 R25: the provider's custom headers, merged into every request. */
  extraHeaders?: Record<string, string>
}

export interface ChatPortDeps {
  /** Injected fetch — never the global (S-06 R10). */
  fetch: AiSdkPortConfig['fetch']
  clock?: AiSdkPortConfig['clock']
  jitter?: AiSdkPortConfig['jitter']
  maxAttempts?: AiSdkPortConfig['maxAttempts']
  baseDelayMs?: AiSdkPortConfig['baseDelayMs']
  maxDelayMs?: AiSdkPortConfig['maxDelayMs']
  /** R16: initial stream idle window (default 600_000; `<= 0` disables). */
  idleTimeoutMs?: AiSdkPortConfig['idleTimeoutMs']
  /** R24: keep `eager_input_streaming` out of anthropic request bodies (default). */
  anthropicEagerInputStreaming?: AiSdkPortConfig['anthropicEagerInputStreaming']
}

/** S-06 接口: build the ChatPort for a provider configuration. */
export function createChatPort(config: ChatPortConfig, deps: ChatPortDeps): ChatPort {
  const portConfig: AiSdkPortConfig = {
    providerType: config.providerType,
    apiKey: config.apiKey,
    model: config.model,
    fetch: deps.fetch,
    ...(config.baseUrl !== undefined ? { baseUrl: config.baseUrl } : {}),
    ...(config.extraHeaders !== undefined ? { extraHeaders: config.extraHeaders } : {}),
    ...(deps.clock !== undefined ? { clock: deps.clock } : {}),
    ...(deps.jitter !== undefined ? { jitter: deps.jitter } : {}),
    ...(deps.maxAttempts !== undefined ? { maxAttempts: deps.maxAttempts } : {}),
    ...(deps.baseDelayMs !== undefined ? { baseDelayMs: deps.baseDelayMs } : {}),
    ...(deps.maxDelayMs !== undefined ? { maxDelayMs: deps.maxDelayMs } : {}),
    ...(deps.idleTimeoutMs !== undefined ? { idleTimeoutMs: deps.idleTimeoutMs } : {}),
    ...(deps.anthropicEagerInputStreaming !== undefined
      ? { anthropicEagerInputStreaming: deps.anthropicEagerInputStreaming }
      : {}),
  }
  return createAiSdkChatPort(portConfig)
}

export { createAiSdkChatPort, type AiSdkPortConfig } from './ai-sdk-port.js'
export { createTextToolCallsMiddleware } from './text-tool-calls.js'
export { listProviderModels, type ListModelsConnection, type ListedModel } from './list-models.js'
export { parseRetryAfterHeader, type FetchLike, type FetchResponseLike } from './fetch-like.js'
export {
  MODEL_CATALOG,
  MODEL_CATALOG_DEFAULTS,
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_OUTPUT,
  limitsFor,
  mergeModelOverride,
  type EffectiveModelFacts,
  type ModelCatalog,
  type ModelLimits,
} from './catalog.js'
// specs/economy R5: the subscription tier's quota proxy (the pure `quotaProxyOf`
// core stays module-local; tests import it from './catalog-quota.js').
export { catalogQuotaProxy } from './catalog-quota.js'
export {
  UpstreamError,
  UpstreamErrorCodes,
  redact,
  classifyUpstreamFailure,
  classifyStreamError,
  wrapNetworkError,
  errorMessageFromBody,
  messageIndicatesContextOverflow,
  isTerminalBusinessCode,
  terminalBusinessError,
  terminalBusinessErrorFromPayload,
  TERMINAL_BUSINESS_ERROR_CODES,
  type UpstreamCode,
} from './errors.js'
export {
  DEFAULT_RETRY_OPTIONS,
  backoffDelay,
  createSeededJitter,
  streamWithRetry,
  systemClock,
  EmptyCompletionError,
  type RetryOptions,
} from './retry.js'
export {
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  STREAM_IDLE_TIMEOUT_RETRY_INCREMENT_MS,
  resolveStreamIdleTimeoutMs,
} from './stream-idle-timeout.js'
