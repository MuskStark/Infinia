import {
  TestRequestSchema,
  type ChatRequest,
  type Clock,
  type TestRequest,
  type TestResult,
} from '@infinia/v2-protocol'

import { ProviderError, firstIssuePath, messageOf, redactSecret, upstreamCodeOf } from './errors.js'
import type { ProviderChatFactory, ResolvedProviderConfig } from './factory.js'
import type { StoredProvider } from './keys.js'

/*
 * The provider connection-test probe (S-15 R24/R50〔2026-12-05 补, card
 * C10〕; domain semantics S-06 R27). Extracted from `service.ts` so that file
 * stays under the 500-line ceiling: the service parses preconditions
 * (existing record, R48 enablement, stored key, factory) and delegates the
 * probe selection here.
 *
 * Two probes, chosen by the request body:
 * - `{modelId}` → exactly ONE shortest chat request to that model (prompt
 *   "ping", `maxOutputTokens` 16, no tools) under a hard 30 s per-request
 *   timeout (the abort watchdog uses the injected `Clock`);
 * - no body → the pre-R50 R24 behaviour, byte-identical (listing probe when
 *   the provider has no served model, else a chat probe with its own model).
 *
 * Every verdict is data (`ok`), never a thrown HTTP error (R24); every
 * upstream message is redacted against the stored key (R23/S-06 R7).
 */

/** Hard per-request cap of the `{modelId}` probe (S-15 R50). */
const MODEL_PROBE_TIMEOUT_MS = 30_000

/** Shortest possible answer budget — the probe only measures reachability. */
const MODEL_PROBE_MAX_OUTPUT_TOKENS = 16

/** The shared shortest prompt (same bytes as the pre-R50 chat probe). */
const PROBE_MESSAGES: ChatRequest['messages'] = [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }]

/** ChatRequest of the `{modelId}` probe: small budget, no tools. */
export function modelProbeRequest(): ChatRequest {
  return {
    messages: PROBE_MESSAGES,
    maxOutputTokens: MODEL_PROBE_MAX_OUTPUT_TOKENS,
  }
}

/**
 * Parse the optional test body (S-15 R50). `undefined`/`null` (no body) →
 * `undefined`; anything else must satisfy the strict `TestRequestSchema`
 * or the route answers 400 `INVALID_BODY` (R6, `details.path`).
 */
export function parseTestBody(body: unknown): TestRequest | undefined {
  if (body === undefined || body === null) return undefined
  const parsed = TestRequestSchema.safeParse(body)
  if (!parsed.success) {
    throw new ProviderError('INVALID_BODY', 'provider test body failed schema validation', firstIssuePath(parsed.error))
  }
  return parsed.data
}

export interface ProviderTestContext {
  record: StoredProvider
  /** The stored secret (already checked non-null by the service). */
  apiKey: string
  factory: ProviderChatFactory
  clock: Clock
  /** `modelId` of the parsed body; `undefined` = the pre-R50 probe choice. */
  modelId: string | undefined
  /** Builds the factory config; `model` defaults to the provider's probe model. */
  connection(model?: string): Promise<ResolvedProviderConfig>
  /** Whether the provider has a stored model known to be served (R24 mark). */
  hasServedModel(): Promise<boolean>
}

/** The R48 short-circuit answer: nothing is probed at all. */
export function disabledResult(providerId: string): TestResult {
  return {
    ok: false,
    error: { code: 'PROVIDER_DISABLED', message: `provider '${providerId}' is disabled` },
  }
}

/** The no-stored-key answer (R23/R24: the verdict is data, never an error). */
export function noKeyResult(providerId: string): TestResult {
  return {
    ok: false,
    error: { code: 'UPSTREAM_AUTH_FAILED', message: `provider '${providerId}' has no API key stored` },
  }
}

/** The no-factory answer (composition root without the chat factory). */
export function noFactoryResult(): TestResult {
  return { ok: false, error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'no chat factory is configured' } }
}

/**
 * Run the connection test with the preconditions already settled (record
 * exists + enabled, key stored, factory present). Picks the probe per R50.
 */
export async function runProviderTest(ctx: ProviderTestContext): Promise<TestResult> {
  const startedAt = ctx.clock.now()
  if (ctx.modelId !== undefined) return probeModel(ctx, startedAt)
  return probeConnection(ctx, startedAt)
}

/** S-06 R27/E61-E62: one shortest chat request to the requested model. */
async function probeModel(ctx: ProviderTestContext, startedAt: number): Promise<TestResult> {
  // `runProviderTest` only routes here with a modelId; narrowed for TS.
  const modelId = ctx.modelId
  if (modelId === undefined) {
    return { ok: false, error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'no modelId reached the probe' } }
  }
  const port = ctx.factory.create(await ctx.connection(modelId))
  // The 30 s watchdog: abort the derived signal, never a user signal — the
  // probe owns this request end to end (R50; UPSTREAM_TIMEOUT stays an MCP
  // domain code, so the timeout lands in UPSTREAM_PROVIDER_FAILED).
  const controller = new AbortController()
  const timer = ctx.clock.setTimeout(() => controller.abort(), MODEL_PROBE_TIMEOUT_MS)
  try {
    for await (const event of port.stream(modelProbeRequest(), controller.signal)) {
      if (event.type === 'finish') break // `finish` is the last event (S-06 R3)
    }
    return { ok: true, latencyMs: Math.max(0, ctx.clock.now() - startedAt), modelId }
  } catch (error) {
    if (controller.signal.aborted) {
      return {
        ok: false,
        modelId,
        error: {
          code: 'UPSTREAM_PROVIDER_FAILED',
          message: `the model health check for '${modelId}' timed out after 30000 ms`,
        },
      }
    }
    return {
      ok: false,
      modelId,
      error: { code: upstreamCodeOf(error), message: redactSecret(messageOf(error), ctx.apiKey) },
    }
  } finally {
    timer.cancel()
  }
}

/** The pre-R50 R24 probe choice: listing first for unserved lists, else chat. */
async function probeConnection(ctx: ProviderTestContext, startedAt: number): Promise<TestResult> {
  const factory = ctx.factory
  if (factory.listModels !== undefined && !(await ctx.hasServedModel())) {
    try {
      await factory.listModels(await ctx.connection(), new AbortController().signal)
      return { ok: true, latencyMs: Math.max(0, ctx.clock.now() - startedAt) }
    } catch (error) {
      return {
        ok: false,
        error: { code: upstreamCodeOf(error), message: redactSecret(messageOf(error), ctx.apiKey) },
      }
    }
  }
  const port = factory.create(await ctx.connection())
  try {
    for await (const event of port.stream({ messages: PROBE_MESSAGES }, new AbortController().signal)) {
      if (event.type === 'finish') break
    }
    return { ok: true, latencyMs: Math.max(0, ctx.clock.now() - startedAt) }
  } catch (error) {
    return {
      ok: false,
      error: { code: upstreamCodeOf(error), message: redactSecret(messageOf(error), ctx.apiKey) },
    }
  }
}
