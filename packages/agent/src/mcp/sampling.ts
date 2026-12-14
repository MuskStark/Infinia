import type {
  ChatMessage,
  ChatRequest,
  Clock,
  Event,
  Logger,
} from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/broker.js'
import type { NegotiateCall, NegotiateContext } from '../permission/broker.js'
import type { Sandbox } from '../permission/service.js'
import type { ChatResolution } from '../providers/index.js'

/**
 * MCP `sampling/createMessage` handling (S-07 R13–R15, card R2.5). The
 * service receives the request params of a server-initiated sampling call
 * plus the session context of the in-flight `tools/call`, and walks the fixed
 * order: budget (R14) → model resolution → approval through the existing
 * `PermissionBrokerService` (R15) → one single-shot streaming completion over
 * the resolved `ChatPort`, aggregated into one MCP result. Every produced
 * frame (`approval.*`, `notification.created`) is returned to the caller for
 * publication — the core never publishes. All server-visible failures are
 * JSON-RPC error results; internal details stay in the log.
 */

/** R14: per-server rolling-window budget (configurable at the composition root). */
export const DEFAULT_SAMPLING_BUDGET_PER_HOUR = 20
/** R13: hard clamp on the server-requested maxTokens (configurable). */
export const DEFAULT_SAMPLING_MAX_TOKENS = 1024
/** The rolling budget window (R14: one hour). */
export const SAMPLING_WINDOW_MS = 3_600_000
/** Server-visible JSON-RPC error code for policy/policy-adjacent failures (R14/R15). */
export const SAMPLING_RPC_ERROR_CODE = -32000
/** Server-visible JSON-RPC error code for malformed request params. */
export const SAMPLING_INVALID_PARAMS_CODE = -32602

/** The negotiation rides no signal when the caller has none (never aborted). */
const NEVER_ABORTED = new AbortController().signal

/** Session context the caller (composition root) derives from the in-flight call. */
export interface McpCallbackContext {
  serverId: string
  /** Display name of the server record; appears in approval titles (R15). */
  serverName: string
  /** The session's model id; null/undefined falls back to the settings default (R13). */
  sessionModel?: string | null | undefined
  /** Session sandbox at decision time (reason line; unused by sampling/form). */
  sandbox: Sandbox
  /**
   * The owning session's broker service (card MCP 收尾): approval frames fold
   * into THAT session's log and `resolveApproval` settles them. When absent,
   * the constructor broker stands in (tests).
   */
  broker?: PermissionBrokerService | undefined
  /** The negotiation context whose frames ride the session log. */
  negotiation: NegotiateContext
}

/** The R13 result shape returned to the MCP server on success. */
export interface SamplingResult {
  role: 'assistant'
  content: { type: 'text'; text: string }
  model: string
  stopReason: 'endTurn'
}

/** JSON-RPC error payload returned to the MCP server. */
export interface McpCallbackError {
  code: number
  message: string
}

export type SamplingOutcome =
  | { ok: true; result: SamplingResult; events: Event[] }
  | { ok: false; error: McpCallbackError; events: Event[] }

/** Model resolution seam: `ProviderService.resolveChat` bound to the session (R13). */
export type ResolveChat = (sessionModel: string | null | undefined) => Promise<ChatResolution>

export interface McpSamplingServiceOptions {
  /**
   * Fallback negotiation path (card R2.5 item 3): used when the callback
   * context names no owning-session broker. Production wiring always passes
   * the session broker through the context, so this stays unset there.
   */
  broker?: PermissionBrokerService | null
  resolveChat: ResolveChat
  clock: Clock
  logger?: Logger
  /** Overrides {@link DEFAULT_SAMPLING_BUDGET_PER_HOUR} (R14). */
  budgetPerHour?: number
  /** Overrides {@link DEFAULT_SAMPLING_MAX_TOKENS} (R13). */
  maxTokensCap?: number
}

interface NormalizedSampling {
  messages: Array<{ role: 'user' | 'assistant'; text: string }>
  systemPrompt: string | null
  maxTokens: number
  temperature: number | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(message: string): { ok: false; error: McpCallbackError } {
  return { ok: false, error: { code: SAMPLING_INVALID_PARAMS_CODE, message } }
}

export class McpSamplingService {
  private readonly broker: PermissionBrokerService | null
  private readonly resolveChat: ResolveChat
  private readonly clock: Clock
  private readonly logger: Logger | undefined
  private readonly budgetPerHour: number
  private readonly maxTokensCap: number
  /** serverId → completion timestamps inside the rolling window (R14). */
  private readonly completions = new Map<string, number[]>()
  private approvalSeq = 0
  private notificationSeq = 0

  constructor(options: McpSamplingServiceOptions) {
    this.broker = options.broker ?? null
    this.resolveChat = options.resolveChat
    this.clock = options.clock
    this.logger = options.logger
    this.budgetPerHour = options.budgetPerHour ?? DEFAULT_SAMPLING_BUDGET_PER_HOUR
    this.maxTokensCap = options.maxTokensCap ?? DEFAULT_SAMPLING_MAX_TOKENS
  }

  /**
   * Handles one server-initiated `sampling/createMessage`. Never throws;
   * resolves with the MCP result or a JSON-RPC error payload plus every frame
   * produced along the way (in emission order).
   */
  async handle(
    params: Record<string, unknown> | undefined,
    ctx: McpCallbackContext,
  ): Promise<SamplingOutcome> {
    const signal = ctx.negotiation.signal ?? NEVER_ABORTED
    // The owning session's broker wins (card MCP 收尾); no broker at all is
    // the fail-closed denial of R15/S-03 R18.
    const broker = ctx.broker ?? this.broker
    if (broker === null) {
      return {
        ok: false,
        error: { code: SAMPLING_RPC_ERROR_CODE, message: 'sampling denied' },
        events: [],
      }
    }

    const normalized = this.normalize(params)
    if (!normalized.ok) return { ok: false, error: normalized.error, events: [] }
    const sampling = normalized.value

    // ① Budget (R14): exhaustion answers directly, no approval, one warning.
    if (!this.withinBudget(ctx.serverId)) {
      this.logger?.warn('sampling budget exhausted', {
        serverId: ctx.serverId,
        used: this.budgetPerHour,
      })
      return {
        ok: false,
        error: { code: SAMPLING_RPC_ERROR_CODE, message: 'sampling budget exhausted' },
        events: [this.budgetNotification(ctx)],
      }
    }

    // Model resolution precedes the approval so the title can name the model
    // (R15); a missing model answers without any frame and without leaks.
    const resolved = await this.resolveChat(ctx.sessionModel ?? null)
    if ('error' in resolved) {
      this.logger?.warn('sampling has no model', { serverId: ctx.serverId })
      return {
        ok: false,
        error: {
          code: SAMPLING_RPC_ERROR_CODE,
          message: 'sampling failed: no model is available',
        },
        events: [],
      }
    }

    // ② Approval (R15): kind sampling, options narrowed, fail-closed broker.
    this.approvalSeq += 1
    const call: NegotiateCall = {
      callId: `sampling_${this.approvalSeq}`,
      tool: 'sampling',
      capability: { effect: 'network', scope: 'outside' },
      key: ctx.serverId,
      sandbox: ctx.sandbox,
      kind: 'sampling',
      title: `Let MCP server "${ctx.serverName}" use model ${resolved.modelId}`,
      reason: `the MCP server asks to borrow model ${resolved.modelId} for one completion`,
    }
    const { resolution, events } = await broker.negotiate(call, ctx.negotiation)
    if (resolution.decision !== 'allow-once') {
      return {
        ok: false,
        error: { code: SAMPLING_RPC_ERROR_CODE, message: 'sampling denied' },
        events,
      }
    }

    // ③ One single-shot streaming completion, aggregated (R13).
    const request: ChatRequest = {
      messages: this.chatMessages(sampling),
      maxOutputTokens: Math.min(Math.max(1, Math.floor(sampling.maxTokens)), this.maxTokensCap),
    }
    if (sampling.temperature !== undefined) request.temperature = sampling.temperature
    let text = ''
    try {
      for await (const event of resolved.port.stream(request, signal)) {
        if (event.type === 'text.delta') text += event.delta
      }
    } catch (error) {
      this.logger?.warn('sampling chat call failed', {
        serverId: ctx.serverId,
        detail: error instanceof Error ? error.message : String(error),
      })
      return { ok: false, error: { code: SAMPLING_RPC_ERROR_CODE, message: 'sampling failed' }, events }
    }
    if (signal.aborted) {
      return {
        ok: false,
        error: { code: SAMPLING_RPC_ERROR_CODE, message: 'sampling cancelled' },
        events,
      }
    }

    // Only successful completions count against the budget (E10: 已成功).
    this.recordCompletion(ctx.serverId)
    return {
      ok: true,
      result: {
        role: 'assistant',
        content: { type: 'text', text },
        model: resolved.modelId,
        stopReason: 'endTurn',
      },
      events,
    }
  }

  // --- internals -------------------------------------------------------------

  /** R13 message mapping: optional system prompt, then text-only messages. */
  private chatMessages(normalized: NormalizedSampling): ChatMessage[] {
    const messages: ChatMessage[] = []
    if (normalized.systemPrompt !== null && normalized.systemPrompt !== '') {
      messages.push({
        role: 'system',
        content: [{ type: 'text', text: normalized.systemPrompt }],
      })
    }
    for (const message of normalized.messages) {
      messages.push({ role: message.role, content: [{ type: 'text', text: message.text }] })
    }
    return messages
  }

  /**
   * Shallow param validation (R13): text-only messages, positive maxTokens.
   * `modelPreferences`/`includeContext`/`stopSequences`/`metadata` are
   * ignored per spec; `systemPrompt` and `temperature` pass through.
   */
  private normalize(
    params: Record<string, unknown> | undefined,
  ): { ok: true; value: NormalizedSampling } | { ok: false; error: McpCallbackError } {
    if (!isRecord(params)) return invalid('sampling params must be a JSON object')
    const rawMessages = params['messages']
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
      return invalid('messages must be a non-empty array')
    }
    const systemPrompt = params['systemPrompt']
    if (systemPrompt !== undefined && typeof systemPrompt !== 'string') {
      return invalid('systemPrompt must be a string')
    }
    const temperature = params['temperature']
    if (temperature !== undefined && typeof temperature !== 'number') {
      return invalid('temperature must be a number')
    }
    const messages: Array<{ role: 'user' | 'assistant'; text: string }> = []
    for (const raw of rawMessages) {
      if (!isRecord(raw)) return invalid('each message must be a JSON object')
      const role = raw['role']
      if (role !== 'user' && role !== 'assistant') {
        return invalid("message role must be 'user' or 'assistant'")
      }
      const content = raw['content']
      if (!isRecord(content)) return invalid('message content must be a JSON object')
      if (content['type'] === 'image' || content['type'] === 'audio') {
        return {
          ok: false,
          error: {
            code: SAMPLING_RPC_ERROR_CODE,
            message: 'sampling with image or audio content is not supported',
          },
        }
      }
      if (content['type'] !== 'text' || typeof content['text'] !== 'string') {
        return invalid('only text message content is supported')
      }
      messages.push({ role, text: content['text'] })
    }
    const maxTokens = params['maxTokens']
    if (typeof maxTokens !== 'number' || !Number.isFinite(maxTokens) || maxTokens <= 0) {
      return invalid('maxTokens must be a positive number')
    }
    return {
      ok: true,
      value: {
        messages,
        systemPrompt: typeof systemPrompt === 'string' ? systemPrompt : null,
        maxTokens,
        temperature,
      },
    }
  }

  /** Rolls the window forward and reports whether a new completion fits (R14). */
  private withinBudget(serverId: string): boolean {
    const now = this.clock.now()
    const stamps = (this.completions.get(serverId) ?? []).filter(
      (ts) => now - ts < SAMPLING_WINDOW_MS,
    )
    this.completions.set(serverId, stamps)
    return stamps.length < this.budgetPerHour
  }

  private recordCompletion(serverId: string): void {
    const stamps = this.completions.get(serverId) ?? []
    stamps.push(this.clock.now())
    this.completions.set(serverId, stamps)
  }

  /** R14: the global warning frame (F1.6: no session, producer-local seq). */
  private budgetNotification(ctx: McpCallbackContext): Event {
    this.notificationSeq += 1
    return {
      seq: this.notificationSeq,
      ts: new Date(this.clock.now()).toISOString(),
      sessionId: '',
      turnId: null,
      type: 'notification.created',
      payload: {
        notificationId: `n_sampling_${this.notificationSeq}`,
        level: 'warning',
        title: 'MCP sampling budget exhausted',
        body: `server '${ctx.serverName}' (${ctx.serverId}) used its hourly sampling budget of ${this.budgetPerHour}`,
      },
    }
  }
}
