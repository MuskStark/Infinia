import type { ChatPort, ChatRequest, ChatEvent, RetrySettings } from '@infinia/v2-protocol'

import { createChatPort, listProviderModels, MODEL_CATALOG } from '@infinia/v2-adapters'
import type { ProviderChatFactory, ProviderService } from '@infinia/v2-agent'

/**
 * Chat port construction for the composition root (provider-configuration
 * card + wiring card): the session stack receives one forwarding port **per
 * session** whose every `stream` resolves the provider configuration from
 * the store through `ProviderService.resolveChat` — with the **session's own
 * model** as the R11 entry value, so the session leg of the chain
 * (`session model → chat.defaultModelId → UNPROCESSABLE_NO_MODEL`) is decided
 * by `ProviderService`. An unresolvable model raises the §3.2 code
 * `UNPROCESSABLE_NO_MODEL` instead of crashing.
 *
 * 〔2026-12-13 补 · specs/settings R38〕the 模型调用重试 card lands here: the
 * `ext.retry` holder is read at EVERY port creation (one per stream), so
 * `enabled:false` collapses the transport to a single attempt, the master's
 * child rows set the attempt budget and the backoff shape, and a configured
 * `fallbackModel` gets one extra re-stream after the primary budget is
 * exhausted with nothing visible on the wire.
 */

/** Error carried when no provider/model/key can be resolved from the store. */
export class NoModelConfiguredError extends Error {
  readonly code: 'UNPROCESSABLE_NO_MODEL' = 'UNPROCESSABLE_NO_MODEL'

  constructor(reason = 'no model provider is configured (create one under /api/v1/providers)') {
    super(reason)
    this.name = 'NoModelConfiguredError'
  }
}

/** A `ChatPort` that refuses every stream with `UNPROCESSABLE_NO_MODEL`. */
export function createNoModelChatPort(): ChatPort {
  return {
    stream() {
      throw new NoModelConfiguredError()
    },
  }
}

/** The retry deps the transport derives from one `ext.retry` group. */
export function retryDepsOf(retry: RetrySettings): {
  maxAttempts: number
  baseDelayMs?: number | undefined
  maxDelayMs?: number | undefined
} {
  if (!retry.enabled) return { maxAttempts: 1 }
  if (retry.exponentialBackoff) return { maxAttempts: retry.maxRetries + 1 }
  // Fixed 1 s pause between attempts: base == max pins the backoff curve.
  return { maxAttempts: retry.maxRetries + 1, baseDelayMs: 1000, maxDelayMs: 1000 }
}

/**
 * Forwarding port for one session (R11): resolution happens per call, so
 * store changes apply from the next stream on without a restart. The shared
 * `ChatPort` seam cannot observe which session is streaming, so the
 * composition root binds one port per session via
 * `SessionServiceOptions.chatForSession`, handing this factory the session's
 * own model id (`null` when unset — `resolveChat` then falls back to the
 * settings default, its own R11 leg).
 *
 * S-06 R22〔2026-12-04 补〕: the resolved provider's per-model override
 * defaults are stamped onto the request here — the effective `compat` rules
 * and the model's default `reasoningEffort` when the request carries neither
 * (an explicit request field, e.g. the session's stored effort, always wins
 * over the model layer). R40〔2026-12-04 补〕: `turn/round.ts`'s
 * `assembleRequest` is the canonical core path and stamps the same facts
 * itself (session effort wins over the model default), so this port's
 * fallback stays dormant on the core path — it keeps covering other streams.
 *
 * R38〔2026-12-13 补〕: when the primary stream throws before yielding any
 * event to the consumer and `fallbackModel` names a different model, the
 * port re-streams once from the fallback's own resolution (which stamps its
 * own compat/effort defaults). Events already yielded are never re-sent.
 */
export function createForwardingChatPort(
  providers: ProviderService,
  resolveSessionModel: () => string | null,
  options?: { fallbackModel?: () => string | null },
): ChatPort {
  return {
    async *stream(request: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatEvent> {
      const resolved = await providers.resolveChat(resolveSessionModel())
      if ('error' in resolved) throw new NoModelConfiguredError(resolved.message)
      const withDefaults: ChatRequest = {
        ...request,
        ...(request.compat === undefined && resolved.compat.length > 0
          ? { compat: resolved.compat }
          : {}),
        ...(request.reasoning === undefined && resolved.reasoningEffort !== undefined
          ? { reasoning: { effort: resolved.reasoningEffort } }
          : {}),
      }
      let yielded = false
      try {
        for await (const event of resolved.port.stream(withDefaults, signal)) {
          yielded = true
          yield event
        }
        return
      } catch (error) {
        const fallbackModel = options?.fallbackModel?.() ?? null
        const canFallback =
          !yielded &&
          !signal.aborted &&
          fallbackModel !== null &&
          fallbackModel !== resolveSessionModel() &&
          fallbackModel !== resolved.modelId
        if (!canFallback) throw error
        const fallback = await providers.resolveChat(fallbackModel)
        if ('error' in fallback) throw error
        for await (const event of fallback.port.stream(withDefaults, signal)) {
          yield event
        }
      }
    },
  }
}

/**
 * The provider service's chat factory over the host's one injected fetch:
 * `create` builds a wire-format port, `listModels` asks the upstream which
 * models the key may use (2026-12-03 补 — before this existed every sync fell
 * back to the generic catalog, so a freshly added vendor offered models it
 * does not serve), `catalog` is the static fallback for context limits.
 * The retry holder is read per `create` (one per stream), so a settings
 * change applies from the next request without a restart (R38).
 */
export function createHostChatFactory(
  fetchLike: Parameters<typeof listProviderModels>[1],
  retryRef?: { current: RetrySettings },
): ProviderChatFactory {
  return {
    create: (config) =>
      createChatPort(config, {
        fetch: fetchLike,
        ...(retryRef === undefined ? {} : retryDepsOf(retryRef.current)),
      }),
    listModels: (connection, signal) => listProviderModels(connection, fetchLike, signal),
    catalog: MODEL_CATALOG,
  }
}
