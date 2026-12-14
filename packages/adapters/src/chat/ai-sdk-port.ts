import { APICallError, type AssistantContent, type ModelMessage, type ToolSet, jsonSchema, streamText, wrapLanguageModel } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModelV3 } from '@ai-sdk/provider'

import type { ChatEvent, ChatFinishReason, ChatPort, ChatRequest, Clock, ProviderType } from '@infinia/v2-protocol'

import {
  classifyStreamError,
  classifyUpstreamFailure,
  terminalBusinessErrorFromPayload,
  UpstreamError,
  wrapNetworkError,
} from './errors.js'
import { parseRetryAfterHeader, toAiSdkFetch, type FetchLike } from './fetch-like.js'
import { asRecord, joinText, parseJson } from './json.js'
import {
  ANTHROPIC_DEFAULT_MAX_TOKENS,
  OPENAI_COMPATIBLE_PROVIDER_NAME,
  reasoningProviderOptions,
  type ChatProviderOptions,
} from './provider-options.js'
import { createTextToolCallsMiddleware } from './text-tool-calls.js'
import { mapSdkUsage } from './usage-map.js'
import {
  DEFAULT_RETRY_OPTIONS,
  createSeededJitter,
  EmptyCompletionError,
  streamWithRetry,
  systemClock,
  type RetryOptions,
} from './retry.js'
import { createLinkedAbortSignal, readNextWithIdleTimeout, resolveStreamIdleTimeoutMs } from './stream-idle-timeout.js'

/**
 * Chat transport on Vercel AI SDK 6.x (S-06, 2026-12-03 改): one `streamText`
 * call per `stream()` — no hand-written SSE parsing. The vendor request/response
 * mapping (URL, auth header, body shape) is owned by `@ai-sdk/openai-compatible`
 * / `@ai-sdk/anthropic` / `@ai-sdk/google`; this module maps our normalized
 * `ChatRequest`/`ChatEvent` onto the SDK's `ModelMessage`/stream parts and
 * routes failures through the S-06 error table. `baseUrl` keeps the S-06
 * convention (vendor root; the version segment is appended here), so the
 * resulting URLs match the previous adapters exactly. Retry, clock and jitter
 * stay ours (R6, R10); `maxRetries: 0` disables the SDK's internal retrying.
 * 〔2026-12-04 补〕R16 idle watchdog, R17 prelude staging, R18 empty-completion
 * retry and terminal business errors, R20 `reasoning.effort` projection and
 * R21 request-local `compat` rules (the model is rebuilt per request because
 * the compat rules ride on the per-request fetch closure).
 */

export interface AiSdkPortConfig {
  /** Injected fetch — the adapter never reads the global (S-06 R10). */
  fetch: FetchLike
  providerType: ProviderType
  /** Vendor root as stored on the provider resource (may be undefined). */
  baseUrl?: string
  apiKey: string
  model: string
  clock?: Clock
  jitter?: () => number
  maxAttempts?: number
  baseDelayMs?: number
  maxDelayMs?: number
  /**
   * R16: initial stream idle window in ms (default 600_000, non-finite →
   * default, `<= 0` disables the watchdog); +30s per retry.
   */
  idleTimeoutMs?: number
  /**
   * R24: when false (the default) every anthropic function tool carries
   * `providerOptions.anthropic.eagerInputStreaming: false`, so the installed
   * SDK omits the `eager_input_streaming` request field some gateways reject.
   * `true` leaves the option unset and the SDK default sends it.
   */
  anthropicEagerInputStreaming?: boolean
  /** R25〔2026-12-04 补〕 (S-15 R48): the provider's custom request headers,
   * merged into every request's headers; Authorization/Content-Type stay the
   * adapter's own (case-insensitive); never logged (R7). */
  extraHeaders?: Record<string, string>
}

const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1'
const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com'
const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com'

/**
 * Join the S-06 vendor root with the SDK's version segment (old URL
 * behaviour). A URL that already ends with that segment — pasted by a user
 * or taken from a vendor preset — is used as is, never doubled.
 */
function withVersionSegment(baseUrl: string, version: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '')
  return trimmed.toLowerCase().endsWith(`/${version.toLowerCase()}`) ? trimmed : `${trimmed}/${version}`
}

function anthropicBaseUrl(baseUrl: string): string {
  return withVersionSegment(baseUrl, 'v1')
}

function geminiBaseUrl(baseUrl: string): string {
  return withVersionSegment(baseUrl, 'v1beta')
}

/**
 * Build the vendor model with the text-form tool-call middleware applied.
 * `compat` (S-06 R21) is request-local, so the model — whose fetch closure
 * carries the selected body rules — is rebuilt per `stream()` call.
 */
function buildModel(config: AiSdkPortConfig, compat: readonly string[] | undefined): LanguageModelV3 {
  const fetch = toAiSdkFetch(config.fetch, config.providerType, compat, config.extraHeaders)
  let model: LanguageModelV3
  switch (config.providerType) {
    case 'openai-compatible': {
      const provider = createOpenAICompatible({
        name: OPENAI_COMPATIBLE_PROVIDER_NAME,
        baseURL: config.baseUrl?.replace(/\/+$/, '') ?? OPENAI_DEFAULT_BASE_URL,
        apiKey: config.apiKey,
        fetch,
        includeUsage: true,
      })
      model = provider(config.model)
      break
    }
    case 'anthropic': {
      const provider = createAnthropic({
        baseURL: anthropicBaseUrl(config.baseUrl ?? ANTHROPIC_DEFAULT_BASE_URL),
        apiKey: config.apiKey,
        fetch,
      })
      model = provider(config.model)
      break
    }
    case 'gemini': {
      const provider = createGoogleGenerativeAI({
        baseURL: geminiBaseUrl(config.baseUrl ?? GEMINI_DEFAULT_BASE_URL),
        apiKey: config.apiKey,
        fetch,
      })
      model = provider(config.model)
      break
    }
    default:
      throw new Error(`INVALID_PROVIDER_TYPE: ${String(config.providerType)}`)
  }
  return wrapLanguageModel({ model, middleware: createTextToolCallsMiddleware() })
}

/** callId → tool name index (Gemini's functionResponse needs the name). */
function toolNames(request: ChatRequest): Map<string, string> {
  const names = new Map<string, string>()
  for (const message of request.messages) {
    if (message.role !== 'assistant') continue
    for (const part of message.content) {
      if (part.type === 'tool_call') names.set(part.callId, part.name)
    }
  }
  return names
}

/** One SDK assistant content part (the element union of `AssistantContent`). */
type SdkAssistantPart = Extract<AssistantContent, readonly unknown[]>[number]

/** Normalized messages → SDK prompt (S-06 消息映射, expressed in SDK shapes). */
function toModelMessages(request: ChatRequest, providerType: ProviderType): { system: string | undefined; messages: ModelMessage[] } {
  const systemTexts: string[] = []
  const messages: ModelMessage[] = []
  const names = toolNames(request)
  for (const message of request.messages) {
    if (message.role === 'system') {
      systemTexts.push(joinText(message.content.map((part) => part.text)))
    } else if (message.role === 'user') {
      messages.push({
        role: 'user',
        content: message.content.map((part) =>
          part.type === 'text'
            ? { type: 'text', text: part.text }
            : { type: 'image', image: part.data, mediaType: part.mediaType },
        ),
      })
    } else if (message.role === 'assistant') {
      // Part order is never reordered: reasoning (when replayed) precedes the
      // text and the tool calls, exactly as the step streamed them (S-06 R15).
      messages.push({
        role: 'assistant',
        content: message.content.flatMap((part): SdkAssistantPart[] => {
          if (part.type === 'text') return [{ type: 'text', text: part.text }]
          if (part.type === 'tool_call') {
            return [
              { type: 'tool-call', toolCallId: part.callId, toolName: part.name, input: part.arguments },
            ]
          }
          // S-06 R15: the reasoning of a tool-call step is replayed only to
          // vendors that accept unsigned reasoning; anthropic/gemini reject a
          // thinking block without a signature, so their history drops it.
          return providerType === 'openai-compatible' ? [{ type: 'reasoning', text: part.text }] : []
        }),
      })
    } else {
      // Tool results travel in one `tool` message per result; the SDK maps them
      // onto the vendor shapes (role:"tool" / tool_result / functionResponse).
      for (const result of message.content) {
        const texts = result.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
        const images = result.content.flatMap((part) => (part.type === 'image' ? [part] : []))
        const output =
          images.length === 0
            ? result.isError
              ? ({ type: 'error-text', value: joinText(texts) } as const)
              : ({ type: 'text', value: joinText(texts) } as const)
            : {
                type: 'content' as const,
                value: [
                  ...texts.map((text) => ({ type: 'text' as const, text })),
                  ...images.map((image) => ({
                    type: 'image-data' as const,
                    data: image.data,
                    mediaType: image.mediaType,
                  })),
                ],
              }
        messages.push({
          role: 'tool',
          content: [{ type: 'tool-result', toolCallId: result.callId, toolName: names.get(result.callId) ?? '', output }],
        })
      }
    }
  }
  return { system: systemTexts.length > 0 ? joinText(systemTexts) : undefined, messages }
}

/**
 * Normalized tools → SDK ToolSet; never executed here (the agent core runs
 * them). R24: on the anthropic wire the `eager_input_streaming` request field
 * is off by default — the flag only re-enables the SDK default.
 */
function toToolSet(request: ChatRequest, config: AiSdkPortConfig): ToolSet | undefined {
  if (request.tools === undefined || request.tools.length === 0) return undefined
  const tools: ToolSet = {}
  const eagerOff =
    config.providerType === 'anthropic' && config.anthropicEagerInputStreaming !== true
      ? { anthropic: { eagerInputStreaming: false } }
      : undefined
  for (const tool of request.tools) {
    // The contract stores a JSON Schema object (S-06 R1); the SDK expects the
    // same shape typed as JSONSchema7.
    const parameters = tool.parameters as unknown as Parameters<typeof jsonSchema>[0]
    tools[tool.name] = {
      description: tool.description,
      inputSchema: jsonSchema(parameters),
      ...(eagerOff !== undefined ? { providerOptions: eagerOff } : {}),
    }
  }
  return tools
}

/** SDK unified finish reason → normalized reason (S-06 finish 映射). */
function mapFinishReason(value: string): ChatFinishReason {
  if (value === 'tool-calls') return 'tool_calls'
  if (value === 'length' || value === 'content-filter') return value === 'length' ? 'length' : 'content_filter'
  return 'stop'
}

/** Read the vendor error family out of an SDK `APICallError` payload. */
function errorTypeOf(data: unknown): string | undefined {
  const record = asRecord(data)?.['error']
  const error = asRecord(record)
  const type = error?.['type']
  const status = error?.['status']
  if (typeof type === 'string' && type !== '') return type
  if (typeof status === 'string' && status !== '') return status
  return undefined
}

/** R18: the vendor error `code` next to the `type` (e.g. `insufficient_quota`). */
function errorCodeOf(data: unknown): unknown {
  const record = asRecord(data)
  const error = asRecord(record?.['error'])
  return error?.['code'] ?? record?.['code']
}

/** S-06 上游错误码表 applied to an AI SDK failure (R7: key redacted here). */
function classifyAiSdkError(error: unknown, apiKey: string): UpstreamError {
  if (APICallError.isInstance(error)) {
    // R18: terminal business payloads outrank status-based classification.
    const business =
      terminalBusinessErrorFromPayload(error.data, apiKey) ??
      terminalBusinessErrorFromPayload(parseJson(error.responseBody ?? ''), apiKey)
    if (business !== null) return business
    return classifyUpstreamFailure({
      status: error.statusCode ?? 500,
      message: error.message,
      errorType: errorTypeOf(error.data),
      errorCode: errorCodeOf(error.data),
      apiKey,
      retryAfterMs: parseRetryAfterHeader(error.responseHeaders?.['retry-after'] ?? null, Date.now()),
    })
  }
  const record = asRecord(error)
  const errorType = record?.['type']
  const message = record?.['message']
  if (typeof errorType === 'string' && typeof message === 'string') {
    // In-stream vendor error frame (e.g. Anthropic `event: error`).
    const business = terminalBusinessErrorFromPayload(record, apiKey)
    if (business !== null) return business
    return classifyStreamError({ errorType, message, apiKey })
  }
  return wrapNetworkError(error, apiKey)
}

/**
 * One `stream()` attempt: a `streamText` run translated to ChatEvents. Exactly
 * one model round-trip (default stop condition); tools are declared, never
 * executed (R11: the agent core runs them and feeds results back). Each attempt
 * runs on its own abort controller linked to the caller's signal (R16), and
 * the idle watchdog window widens by 30s per already-failed attempt.
 */
function makeAttempt(
  request: ChatRequest,
  config: AiSdkPortConfig,
  model: LanguageModelV3,
  signal: AbortSignal,
): () => Promise<AsyncIterable<ChatEvent>> {
  const { system, messages } = toModelMessages(request, config.providerType)
  // R20: the effort rides as vendor providerOptions; an absent effort adds
  // nothing (undefined is never passed to the SDK).
  const providerOptions: ChatProviderOptions | undefined = reasoningProviderOptions(
    config.providerType,
    request.reasoning?.effort,
    request.maxOutputTokens,
  )
  let attempts = 0 // failed attempts so far; attempt k uses base + (k-1)×30s (R16)
  return async () => {
    const idleTimeoutMs = resolveStreamIdleTimeoutMs(config.idleTimeoutMs, attempts)
    attempts += 1
    const linked = createLinkedAbortSignal(signal)
    try {
      let result: ReturnType<typeof streamText>
      try {
        result = streamText({
          model,
          ...(system !== undefined ? { system } : {}),
          messages,
          // An empty ToolSet omits `tools` from every vendor body, same as
          // leaving it out (verified in the provider request builders).
          tools: toToolSet(request, config) ?? {},
          maxRetries: 0,
          abortSignal: linked.signal,
          ...(providerOptions !== undefined ? { providerOptions } : {}),
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          ...(request.topP !== undefined ? { topP: request.topP } : {}),
          ...(request.maxOutputTokens !== undefined
            ? { maxOutputTokens: request.maxOutputTokens }
            : config.providerType === 'anthropic'
              ? { maxOutputTokens: ANTHROPIC_DEFAULT_MAX_TOKENS }
              : {}),
          onError: () => {
            // Failures surface as `error` stream parts; never log the request.
          },
        })
      } catch (error) {
        throw wrapNetworkError(error, config.apiKey)
      }
      return translateStream(result, config, signal, idleTimeoutMs, linked.controller)
    } finally {
      linked.cleanup()
    }
  }
}

async function* translateStream(
  result: ReturnType<typeof streamText>,
  config: AiSdkPortConfig,
  signal: AbortSignal,
  idleTimeoutMs: number,
  attemptController: AbortController,
): AsyncGenerator<ChatEvent, void, void> {
  let finishReason: ChatFinishReason = 'stop'
  // R17: prelude staging — events that carry no visible output are withheld
  // until the attempt commits, and dropped wholesale if it fails, so the retry
  // loop can replay the request without leaking attempt-scoped events.
  const staged: ChatEvent[] = []
  let committed = false
  const iterator = result.fullStream[Symbol.asyncIterator]()
  try {
    for (;;) {
      const next = await readNextWithIdleTimeout(iterator, {
        timeoutMs: idleTimeoutMs,
        clock: config.clock ?? systemClock,
        controller: attemptController,
        userSignal: signal,
      })
      if (next.done === true) break
      const part = next.value
      switch (part.type) {
        case 'text-delta':
          if (part.text === '') {
            staged.push({ type: 'text.delta', delta: part.text })
            break
          }
          committed = true
          yield* staged.splice(0) // R17: flush the withheld prelude in order
          yield { type: 'text.delta', delta: part.text }
          break
        case 'reasoning-delta':
          if (part.text === '') {
            staged.push({ type: 'reasoning.delta', delta: part.text })
            break
          }
          committed = true
          yield* staged.splice(0)
          yield { type: 'reasoning.delta', delta: part.text }
          break
        case 'tool-input-start':
          // R17: the begin frame alone does not commit the attempt.
          staged.push({ type: 'tool_call.begin', callId: part.id, name: part.toolName })
          break
        case 'tool-input-delta':
          committed = true
          yield* staged.splice(0)
          yield { type: 'tool_call.delta', callId: part.id, argumentsDelta: part.delta }
          break
        case 'tool-input-end':
          committed = true
          yield* staged.splice(0)
          yield { type: 'tool_call.end', callId: part.id }
          break
        case 'finish-step':
          finishReason = mapFinishReason(part.finishReason)
          // R17: usage is attempt-scoped — staged so an empty-completion retry
          // never releases it twice. R19: cache-read/reasoning breakdowns ride
          // along as optional fields (see usage-map.ts).
          staged.push({ type: 'usage', usage: mapSdkUsage(part.usage) })
          break
        case 'error': {
          const error = classifyAiSdkError(part.error, config.apiKey)
          if (committed) error.committed = true
          throw error
        }
        case 'abort':
          return
        default:
          // Stream lifecycle, response metadata, raw, tool-call/result echoes:
          // covered by the parts above or irrelevant to the contract.
          break
      }
      if (signal.aborted) return
    }
    if (signal.aborted) return
    if (!committed && finishReason === 'stop') {
      // R18: empty completion — nothing was committed, so the staged events
      // (usage included) are dropped and the retry loop decides.
      throw new EmptyCompletionError(finishReason)
    }
    yield* staged.splice(0)
    // R3: exactly one finish; a stream without a finish frame ends as `stop`.
    yield { type: 'finish', reason: finishReason }
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof EmptyCompletionError) throw error
    if (error instanceof UpstreamError) {
      if (committed) error.committed = true
      throw error
    }
    const wrapped = wrapNetworkError(error, config.apiKey)
    if (committed) wrapped.committed = true
    throw wrapped
  } finally {
    // Fire-and-forget close: the watchdog (or the user) aborts the attempt
    // controller, so the SDK stream unwinds on its own; awaiting return()
    // could hang forever on exactly the stalled stream this watchdog exists
    // for (R16). Cancellation keeps today's quiet no-finish ending (R9).
    try {
      const close = iterator.return?.()
      if (close !== undefined) close.catch(() => {})
    } catch {
      // The iterator may already be unwound; closing is best-effort.
    }
  }
}

/** S-06 接口: AI SDK transport factory for the three provider types. */
export function createAiSdkChatPort(config: AiSdkPortConfig): ChatPort {
  buildModel(config, undefined) // validates providerType eagerly
  const retry: RetryOptions = {
    maxAttempts: config.maxAttempts ?? DEFAULT_RETRY_OPTIONS.maxAttempts,
    baseDelayMs: config.baseDelayMs ?? DEFAULT_RETRY_OPTIONS.baseDelayMs,
    maxDelayMs: config.maxDelayMs ?? DEFAULT_RETRY_OPTIONS.maxDelayMs,
  }
  const clock = config.clock ?? systemClock
  const jitter = config.jitter ?? createSeededJitter()
  return {
    stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
      // R21: `compat` is request-local and lives on the per-request fetch
      // closure, so the model is built per call (still no shared state, R11).
      const model = buildModel(config, request.compat)
      return streamWithRetry(makeAttempt(request, config, model, signal), retry, clock, jitter, signal)
    },
  }
}
