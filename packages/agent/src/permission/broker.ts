import type {
  ApprovalForm,
  ApprovalKind,
  ApprovalRequest,
  ApprovalResolution,
  Clock,
  Event,
  JsonValue,
  Logger,
  PermissionBroker,
} from '@infinia/v2-protocol'

import { hasMatchingPermissionHooks, permissionAutoResolution, runPermissionRequestHook } from '../hooks/index.js'
import type { HooksRuntime, PermissionHookAuto } from '../hooks/index.js'
import { allowAlwaysRule } from './rules.js'
import type { UserRule } from './rules.js'
import type { Capability, Sandbox } from './service.js'

/**
 * Async permission negotiation (plan §3.4, spec S-03 R14–R18; card R1.3).
 * When the synchronous decision is `ask` (policy `on-request`), the turn
 * runner calls `negotiate`. The core never publishes: produced
 * `approval.requested` / `approval.resolved` frames are handed back to the
 * caller — immediately via the `emit` callback so the client sees the request
 * while it is pending, and as a list in the result. Fail-closed invariant:
 * timeout, cancellation and a missing broker connection all resolve
 * `{ decision: 'deny', by: 'timeout' | 'cancel' }` (R16–R18).
 */

/** Default approval deadline; fixed for this version, no configuration surface (R16). */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 120000

/**
 * An approval resolution that may carry the elicitation form values (S-07
 * R16, card R2.5): the transport layers (approval router → HTTP resolve body)
 * add `form` for `kind:"form"` approvals; the negotiation passes it through
 * to the caller untouched and never writes it into a frame.
 */
export type NegotiationResolution = ApprovalResolution & {
  form?: Record<string, string | number | boolean> | undefined
}

/** The `approval.requested` payload incl. the S-07 R17 kind/form extras. */
type NegotiationRequest = ApprovalRequest & { kind?: ApprovalKind; form?: ApprovalForm }

/** One awaited tool call, from the runner to `negotiate`. */
export interface NegotiateCall {
  /** Tool call id, same value as the `approval.requested` payload (§3.3). */
  callId: string
  /** Tool name; also the `tool` field of an allow-always rule (R12). */
  tool: string
  /** Static capability of the tool, used for the reason line. */
  capability: Capability
  /** Decision key of this call; becomes the `match` of an allow-always rule. */
  key: string
  /** Session sandbox level at decision time (reason line). */
  sandbox: Sandbox
  /** Full command string; present only for command-execution tools (R8). */
  command?: string
  /** S-07 R17 approval kind; absent reads as `'tool'` (card R2.5). */
  kind?: ApprovalKind
  /** `kind:"form"` only: the elicitation payload carried verbatim (S-07 R16). */
  form?: ApprovalForm
  /**
   * C28 (specs/hooks/SPEC.md R15): the validated tool input, carried to the
   * `PermissionRequest` hook's stdin; absent for sampling/form approvals.
   */
  input?: Record<string, JsonValue>
  /** Title override for sampling/form approvals; default derives from tool/command. */
  title?: string
  /** Reason override for sampling/form approvals (English short line). */
  reason?: string
}

/** Session context of the call; frames are built from it. */
export interface NegotiateContext {
  sessionId: string
  turnId: string
  /** Bound workspace root, or null when the session has none (R14). */
  workspaceRoot: string | null
  /** Supplies the next frame `seq` from the session log; called per produced frame. */
  nextSeq: () => number
  /** Aborting settles the wait as `{deny, by:'cancel'}` (R17). */
  signal?: AbortSignal
  /**
   * Called synchronously as each frame is produced (requested first, resolved
   * at settle time) so the caller can publish before the promise resolves.
   * The core does not publish — it only produces event objects.
   */
  emit?: (event: Event) => void
}

/** Outcome of one negotiation: the resolution, the produced frames, and — for
 * `allow-always` — the rule object the caller must persist via `appendRule`.
 * `denySuffix` (C28 R15) preempts the default by-suffix when a
 * `PermissionRequest` hook auto-denied, so its reason reaches the message. */
export interface NegotiateResult {
  resolution: NegotiationResolution
  /** The produced frames in emission order: requested, then resolved. */
  events: Event[]
  rule?: UserRule
  denySuffix?: string
}

export interface PermissionBrokerServiceOptions {
  /**
   * The injected negotiation port. `undefined`/`null` means no broker
   * connection: every negotiation fails closed immediately (R18).
   */
  broker?: PermissionBroker | null
  clock: Clock
  logger?: Logger
  /** Deadline in ms; defaults to {@link DEFAULT_APPROVAL_TIMEOUT_MS} (R16). */
  timeoutMs?: number
  /** C28: hook runtime for the `PermissionRequest` event; absent → no step (R16). */
  hooks?: HooksRuntime
  /**
   * Mints the next approval id. Approval ids are addressed without a session
   * (`POST /api/v1/approvals/:id`), so a host that runs several brokers hands
   * them one shared sequence; the default numbers `a_1, a_2, …` per instance.
   */
  nextApprovalId?: () => string
}

interface PendingEntry {
  turnId: string
  /** Frees the injected port (abort) without producing a frame. */
  abort(): void
  /** Settles exactly once; returns the resolved frame (null when already settled). */
  settle(resolution: NegotiationResolution): Event | null
}

export class PermissionBrokerService {
  private readonly broker: PermissionBroker | null
  private readonly clock: Clock
  private readonly logger: Logger | undefined
  private readonly timeoutMs: number
  /** C28: the `PermissionRequest` hook runtime; absent → the step never runs. */
  private readonly hooks: HooksRuntime | undefined
  private readonly pending = new Map<string, PendingEntry>()
  private nextId = 1
  private readonly mintApprovalId: () => string

  constructor(options: PermissionBrokerServiceOptions) {
    this.broker = options.broker ?? null
    this.clock = options.clock
    this.logger = options.logger
    this.timeoutMs = options.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS
    this.hooks = options.hooks
    this.mintApprovalId = options.nextApprovalId ?? (() => `a_${this.nextId++}`)
  }

  /** Ids of approvals waiting for a decision, in request order (R15). */
  pendingApprovalIds(): string[] {
    return [...this.pending.keys()]
  }

  /**
   * Negotiates one ask (S-03 §接口): emits `approval.requested`, waits for the
   * injected broker port (deadline, abort handled by the port), then emits
   * `approval.resolved`. Without a broker connection it fails closed at once:
   * both frames are produced immediately and the resolution is deny/timeout
   * (R18). An `allow-always` decision additionally returns the rule object
   * the caller persists with `appendRule` (R12).
   */
  async negotiate(call: NegotiateCall, ctx: NegotiateContext): Promise<NegotiateResult> {
    const approvalId = this.mintApprovalId()
    const events: Event[] = []
    const deliver = (event: Event): void => {
      events.push(event)
      ctx.emit?.(event)
    }

    // C28 R15: the PermissionRequest hooks run BEFORE the requested frame is
    // built (no user race window). An allow/deny auto-resolution publishes
    // the requested frame and settles it immediately; ask / no decision /
    // failure (fail-closed) fall through to the broker wait below. With no
    // matching hook the negotiation stays fully synchronous (R16 fast path).
    const auto =
      this.hooks !== undefined && hasMatchingPermissionHooks(this.hooks, call.tool)
        ? await this.permissionHookDecision(call, ctx)
        : null
    deliver(this.buildRequested(approvalId, call, ctx))
    if (auto !== null) {
      this.logger?.debug('approval auto-resolved by PermissionRequest hook', {
        approvalId,
        callId: call.callId,
        sessionId: ctx.sessionId,
        decision: auto.resolution.decision,
      })
      deliver(this.buildResolved(approvalId, auto.resolution, ctx))
      return {
        resolution: auto.resolution,
        events,
        ...(auto.denySuffix !== undefined ? { denySuffix: auto.denySuffix } : {}),
      }
    }

    if (this.broker === null) {
      this.logger?.warn('approval failed closed: no broker connection', {
        approvalId,
        callId: call.callId,
        sessionId: ctx.sessionId,
      })
      const resolution: ApprovalResolution = { decision: 'deny', by: 'timeout' }
      deliver(this.buildResolved(approvalId, resolution, ctx))
      return { resolution, events }
    }

    let finish!: (outcome: { resolution: NegotiationResolution }) => void
    const settled = new Promise<{ resolution: NegotiationResolution }>((resolve) => {
      finish = resolve
    })
    let done = false
    // Own controller per negotiation: turn cancellation aborts it (R17), which
    // makes the injected port settle {deny, by:'cancel'} and clean its own state.
    const controller = new AbortController()
    const onCallerAbort = (): void => {
      controller.abort()
    }
    if (ctx.signal !== undefined) {
      if (ctx.signal.aborted) controller.abort()
      else ctx.signal.addEventListener('abort', onCallerAbort, { once: true })
    }
    const entry: PendingEntry = {
      turnId: ctx.turnId,
      abort: () => {
        controller.abort()
      },
      settle: (resolution) => {
        if (done) return null
        done = true
        this.pending.delete(approvalId)
        ctx.signal?.removeEventListener('abort', onCallerAbort)
        const resolvedEvent = this.buildResolved(approvalId, resolution, ctx)
        deliver(resolvedEvent)
        finish({ resolution })
        return resolvedEvent
      },
    }
    this.pending.set(approvalId, entry)

    const request = this.buildRequest(approvalId, call, ctx)
    // 〔2026-12-13 补 · 代码审查〕R18: a port that fails — rejects or throws —
    // is "no usable broker": fail closed at once (deny/timeout, both frames
    // on record) instead of leaving the approval pending forever.
    const failClosed = (error: unknown): void => {
      this.logger?.warn('approval failed closed: broker port failed', {
        approvalId,
        callId: call.callId,
        sessionId: ctx.sessionId,
        message: error instanceof Error ? error.message : String(error),
      })
      entry.settle({ decision: 'deny', by: 'timeout' })
    }
    try {
      void this.broker
        .requestApproval(request, { timeoutMs: this.timeoutMs, signal: controller.signal })
        .then((resolution) => entry.settle(resolution), failClosed)
    } catch (error) {
      failClosed(error)
    }

    const { resolution } = await settled
    const result: NegotiateResult = { resolution, events }
    if (resolution.decision === 'allow-always') {
      result.rule = allowAlwaysRule(call.tool, call.key)
    }
    return result
  }

  /**
   * Settles every pending approval of a cancelled turn as deny/cancel (R17)
   * and returns their `approval.resolved` frames; the caller publishes them
   * before its own `turn.cancelled` frame. Callers that consume `negotiate`'s
   * result publish the resolved frame from there instead — never both.
   */
  cancelTurn(turnId: string): Event[] {
    const events: Event[] = []
    for (const entry of [...this.pending.values()]) {
      if (entry.turnId !== turnId) continue
      entry.abort()
      const resolved = entry.settle({ decision: 'deny', by: 'cancel' })
      if (resolved !== null) events.push(resolved)
    }
    return events
  }

  // --- frame builders -------------------------------------------------------

  /**
   * C28 R15: the PermissionRequest hook chain (matcher = the tool name) and
   * its auto-resolution; `null` when nothing is wired/matched or the net
   * decision leaves the negotiation to the user (ask / no decision / failed
   * hook — fail-closed).
   */
  private async permissionHookDecision(call: NegotiateCall, ctx: NegotiateContext): Promise<PermissionHookAuto | null> {
    const hooks = this.hooks
    if (hooks === undefined || !hasMatchingPermissionHooks(hooks, call.tool)) return null
    const outcome = await runPermissionRequestHook(hooks, {
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      cwd: ctx.workspaceRoot ?? '',
      signal: ctx.signal ?? new AbortController().signal,
      log: this.logger,
    }, call.tool, call.input)
    this.logger?.debug(`hook PermissionRequest recorded for ${call.tool}`, {
      event: 'PermissionRequest',
      tool: call.tool,
      decision: outcome.decision,
      ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
    })
    return permissionAutoResolution(outcome)
  }

  private nowIso(): string {
    return new Date(this.clock.now()).toISOString()
  }

  private buildRequest(approvalId: string, call: NegotiateCall, ctx: NegotiateContext): NegotiationRequest {
    const request: NegotiationRequest = {
      approvalId,
      callId: call.callId,
      title: this.titleFor(call),
      reason: this.reasonFor(call),
      options: this.optionsFor(call, ctx),
    }
    if (call.command !== undefined) request.command = call.command
    if (call.kind !== undefined) request.kind = call.kind
    if (call.form !== undefined) request.form = call.form
    return request
  }

  private buildRequested(approvalId: string, call: NegotiateCall, ctx: NegotiateContext): Event {
    return {
      seq: ctx.nextSeq(),
      ts: this.nowIso(),
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      type: 'approval.requested',
      payload: this.buildRequest(approvalId, call, ctx),
    }
  }

  private buildResolved(approvalId: string, resolution: ApprovalResolution, ctx: NegotiateContext): Event {
    return {
      seq: ctx.nextSeq(),
      ts: this.nowIso(),
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      type: 'approval.resolved',
      payload: {
        approvalId,
        decision: resolution.decision,
        by: resolution.by,
      },
    }
  }

  /** English developer-facing short line (S-03 events table; i18n stays frontend). */
  private titleFor(call: NegotiateCall): string {
    if (call.title !== undefined) return call.title
    return call.command !== undefined ? 'Run command' : `Run ${call.tool}`
  }

  private reasonFor(call: NegotiateCall): string {
    if (call.reason !== undefined) return call.reason
    return `${call.capability.effect}/${call.capability.scope} requires approval under ${call.sandbox}`
  }

  /**
   * R14: allow-always is only offered when a workspace can hold the rule.
   * Sampling and form approvals (S-07 R15/R16) never offer it — there is no
   * rule key a repeat decision could match on.
   */
  private optionsFor(call: NegotiateCall, ctx: NegotiateContext): ApprovalRequest['options'] {
    if (call.kind === 'sampling' || call.kind === 'form') return ['allow-once', 'deny']
    return ctx.workspaceRoot === null ? ['allow-once', 'deny'] : ['allow-once', 'allow-always', 'deny']
  }
}
