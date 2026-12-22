import type { Clock, JsonValue, McpToolCallResult, McpToolResult } from '@infinia/v2-protocol'

import { decidePermission } from '../tools/index.js'
import { isPlainJsonObject } from '../tools/index.js'
import type { SessionPermissionContext } from '../session/permission-context.js'

import { describeTool } from './projection.js'
import type { DescribedMcpTool, ProjectedScope, ReachesOutside } from './projection.js'
import { contentBlocksOf, ensureConnected } from './service-runtime.js'
import { McpServiceError } from './types.js'
import type { McpRuntimePort } from './types.js'

/**
 * The `tools/call` routes (S-07, card R6.4 §5): the 〔2026-12-03 补〕 route
 * shape (no session) plus the R28 App-forwarded call — the session's own
 * permission decision (same ruler as a model-initiated call), the
 * `app_<n>` ask registry with its 10-minute window, and the R23 `meta`
 * passthrough. Connection concerns ride {@link ensureConnected}; every
 * decision rides the injected `sessionPermission` option (wired by the
 * composition root in a later card).
 */

/** The two shapes of the R28 call route (card R6.4 §5). */
export type McpToolCallOutcome =
  | { result: McpToolCallResult }
  | { pending: { approvalId: string; options: string[] } }

export interface McpToolCallOptions {
  signal?: AbortSignal
  /**
   * Marks the App-forwarded call (R28): decides with the session's facts.
   * 〔2026-12-11 修订 · 卡 R8.5〕`null` is the tools-page App that belongs to
   * no session (specs/web R124 ④) — it decides with the default facts; an
   * ABSENT key stays the old unchecked direct call.
   */
  sessionId?: string | null
  /** Retries an allowed ask exactly once (R28/E22). */
  approvalId?: string
}

/** R28: a registered ask stays answerable for 10 minutes. */
export const APP_APPROVAL_TTL_MS = 600_000

export interface McpToolCallerDeps {
  runtime: McpRuntimePort
  clock: Clock
  /** Throws `MCP_SERVER_NOT_FOUND` when the id is neither stored nor builtin. */
  requireServer: (serverId: string) => Promise<void>
  /**
   * R11 〔2026-12-10 修订〕: whether the id is a composition-root builtin —
   * its tools are workspace-confined (R32), so the permission evaluation sees
   * `scope: 'workspace'`; user servers evaluate `outside`.
   */
  isBuiltin: (serverId: string) => boolean
  /**
   * R11 〔2026-12-12 实施修订 · 卡 R9.9〕: whether ONE call of a builtin
   * reaches outside the workspace (the definition table's `reachesOutside`).
   * Such a call is judged `outside` instead of `workspace`; absent, or false
   * for a call, the static builtin scope decides.
   */
  reachesOutside?: ((serverId: string, tool: string, args: unknown) => boolean) | undefined
  /**
   * R28: the session's permission facts (S-03: sandbox, policy, rules, mode),
   * `null` for an unknown/disposed session. The composition root binds
   * `SessionService.sessionPermission` in a later card.
   */
  sessionPermission?: ((sessionId: string) => SessionPermissionContext | null) | undefined
  /**
   * 〔2026-12-11 修订 · 卡 R8.5〕 The default facts of a no-session App call
   * (`sessionId: null`, the tools page), `null` when the host provides none —
   * such a call is then refused. The composition root binds
   * `SessionService.defaultPermission`.
   */
  defaultPermission?: (() => SessionPermissionContext | null) | undefined
}

/** One registered ask (R28); `used` marks the consumed allow-once retry. */
interface PendingAppApproval {
  approvalId: string
  serverId: string
  tool: string
  args: JsonValue
  sessionId: string | null
  status: 'pending' | 'allow-once' | 'deny'
  createdAt: number
  expiresAt: number
  used: boolean
}

/** Deep JSON equality of the registered and the resent arguments (R28). */
function argsMatch(a: JsonValue, b: JsonValue): boolean {
  return canonicalJson(a) === canonicalJson(b)
}

/** Key-order-independent JSON serialization for {@link argsMatch}. */
function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function toolNotFound(tool: string, serverId: string): McpServiceError {
  return new McpServiceError('TOOL_NOT_FOUND', `tool '${tool}' is not exposed by server '${serverId}'`)
}

/**
 * 〔2026-12-03 补〕narrowing of the port outcome, now with the R23 `meta`
 * passthrough (verbatim JSON-object `_meta`, omitted when empty). A
 * tool-level failure stays a 200-shaped `isError:true`; the deadline maps to
 * `UPSTREAM_TIMEOUT`; everything else — including a dropped connection — to
 * `UPSTREAM_MCP_FAILED`.
 */
export function resultToCallResult(result: McpToolResult): McpToolCallResult {
  if (result.ok) {
    const meta = isPlainJsonObject(result.meta) && Object.keys(result.meta).length > 0 ? result.meta : undefined
    return {
      content: contentBlocksOf(result.output),
      isError: false,
      ...(meta !== undefined ? { meta } : {}),
    }
  }
  if (result.error.code === 'TOOL_EXEC_FAILED') {
    return { content: [{ type: 'text', text: result.error.message }], isError: true }
  }
  if (result.error.code === 'UPSTREAM_TIMEOUT') throw new McpServiceError('UPSTREAM_TIMEOUT', result.error.message)
  throw new McpServiceError('UPSTREAM_MCP_FAILED', result.error.message)
}

/** Per-call port options: the route's signal, the R33 deadline and the R32a session, if any. */
function callOptionsOf(
  options: McpToolCallOptions | undefined,
  described: DescribedMcpTool,
): { signal?: AbortSignal; timeoutMs?: number; sessionId?: string } {
  return {
    ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    ...(described.timeoutMs !== undefined ? { timeoutMs: described.timeoutMs } : {}),
    // R32a: the App-forwarded call's session names the workspace the built-in
    // servers resolve; the legacy route (no session) adds nothing.
    // 〔2026-12-11 修订 · 卡 R8.5〕only a STRING session reaches `_meta` — the
    // no-session App resolves its workspace from the "no session" side.
    ...(typeof options?.sessionId === 'string' ? { sessionId: options.sessionId } : {}),
  }
}

export class McpToolCaller {
  private readonly pending = new Map<string, PendingAppApproval>()
  private counter = 0

  constructor(private readonly deps: McpToolCallerDeps) {}

  /**
   * The R28 entry point: without `sessionId` exactly the legacy behaviour
   * (〔2026-12-03 补〕); with one — a string session or the R28 修订 `null`
   * no-session App — the session-permission forwarding flow.
   */
  async call(serverId: string, tool: string, args: JsonValue, options?: McpToolCallOptions): Promise<McpToolCallOutcome> {
    if (options?.sessionId === undefined) {
      return { result: await this.callUnchecked(serverId, tool, args, options) }
    }
    return this.callForSession(serverId, tool, args, options.sessionId, options)
  }

  /** The legacy route shape, unchanged for callers that want only a result. */
  async callUnchecked(serverId: string, tool: string, args: JsonValue, options?: McpToolCallOptions): Promise<McpToolCallResult> {
    await this.deps.requireServer(serverId)
    await ensureConnected(this.deps.runtime, serverId)
    const listings = await this.deps.runtime.listTools(serverId)
    const described = describeTool(serverId, listings, tool, this.scopeOf(serverId))
    if (described === null) throw toolNotFound(tool, serverId)
    const result = await this.deps.runtime.callTool(serverId, tool, args, callOptionsOf(options, described))
    return resultToCallResult(result)
  }

  /**
   * R28: answers a registered ask (`allow-once` / `deny`). Unknown or expired
   * ids are `APPROVAL_NOT_FOUND`; a second answer to an already-resolved
   * record is `APPROVAL_CONFLICT`. No events are published — the ask never
   * entered the session log (S-07 修订, R28).
   */
  async resolveAppApproval(approvalId: string, decision: 'allow-once' | 'deny'): Promise<{ approvalId: string; decision: 'allow-once' | 'deny' }> {
    this.dropExpired()
    const record = this.pending.get(approvalId)
    if (record === undefined) {
      throw new McpServiceError('APPROVAL_NOT_FOUND', `no pending app approval '${approvalId}'`)
    }
    if (record.status !== 'pending') {
      throw new McpServiceError('APPROVAL_CONFLICT', `app approval '${approvalId}' was already resolved`)
    }
    record.status = decision
    return { approvalId, decision }
  }

  // --- internals ------------------------------------------------------------

  /** R11 修订: the capability scope the projection and the decision use. */
  private scopeOf(serverId: string): ProjectedScope {
    return this.deps.isBuiltin(serverId) ? 'workspace' : 'outside'
  }

  /**
   * R28 steps 1–4: resolve the listing (app-callable only), honour an
   * `approvalId` retry, decide with the session's facts (deny → 403, ask → a
   * registered `app_<n>` and no call), then execute like the legacy route.
   */
  private async callForSession(
    serverId: string,
    tool: string,
    args: JsonValue,
    sessionId: string | null,
    options: McpToolCallOptions,
  ): Promise<McpToolCallOutcome> {
    await this.deps.requireServer(serverId)
    await ensureConnected(this.deps.runtime, serverId)
    const listings = await this.deps.runtime.listTools(serverId)
    // R11 修订: the builtin's declaration, narrowed to this server.
    const reachesOutside: ReachesOutside | undefined =
      this.deps.reachesOutside === undefined ? undefined : (name, args) => this.deps.reachesOutside?.(serverId, name, args) ?? false
    const described = describeTool(serverId, listings, tool, this.scopeOf(serverId), reachesOutside)
    if (described === null) throw toolNotFound(tool, serverId)
    if (!described.appCallable) {
      throw new McpServiceError('TOOL_NOT_FOUND', `tool '${tool}' is not callable by an App of server '${serverId}'`)
    }
    this.dropExpired()
    if (options.approvalId !== undefined) {
      return this.retryWithApproval(serverId, tool, args, options.approvalId, options, described)
    }
    // 〔2026-12-11 修订 · 卡 R8.5〕`null` (the tools-page App) decides with the
    // default facts; a string session with no facts stays SESSION_NOT_FOUND.
    const ctx =
      sessionId === null
        ? (this.deps.defaultPermission?.() ?? null)
        : (this.deps.sessionPermission?.(sessionId) ?? null)
    if (ctx === null) {
      if (sessionId === null) {
        throw new McpServiceError('PERMISSION_DENIED', 'app calls without a session are not available here')
      }
      throw new McpServiceError('SESSION_NOT_FOUND', `session '${sessionId}' does not exist`)
    }
    // R28: the model's own ruler (S-03). The runner derives the decision key
    // as `tool.target?.(input) ?? tool.name`; projected tools declare no
    // `target`, so the key is the projected registry name (R10-fitted). The
    // capability carries the R11 修订 scope — `workspace` for the builtins
    // (R32 confines their paths), `outside` for user servers — so the same
    // table cell decides as for a model-initiated call. 〔2026-12-12 修订 ·
    // 卡 R9.9〕 a builtin that declares `reachesOutside` is judged per call,
    // exactly as the runner's `capabilityOf` does for the model.
    const capability = described.capabilityOfArgs?.(args) ?? described.capability
    // 〔2026-12-22 修订 · 待用户审阅〕 an App-initiated READ is never asked: the
    // rule above reads "read tools pass in the default mode", but a user
    // server's tools carry scope `outside`, and read/outside asks under the
    // default sandbox — so a third-party App that polls its own server would
    // raise a confirmation per call. Only user servers on the App path (a
    // `sessionId` field is present) are covered: a builtin keeps its table
    // verdict, so Excel's absolute-path read still asks (E34), and the
    // model's calls are judged by the table as before.
    const appRead = sessionId !== undefined && capability.effect === 'read' &&
      this.scopeOf(serverId) === 'outside'
    const verdict = appRead
      ? 'allow'
      : decidePermission({
      tool: described.projectedName,
      capability,
      key: described.projectedName,
      sandbox: ctx.sandbox,
      policy: ctx.policy,
      rules: ctx.rules,
      ...(ctx.mode !== undefined ? { mode: ctx.mode } : {}),
      })
    if (verdict === 'deny') {
      throw new McpServiceError(
        'PERMISSION_DENIED',
        `permission denied for tool "${described.projectedName}": ${capability.effect}/${capability.scope} is not permitted for session '${sessionId}'`,
      )
    }
    if (verdict === 'ask') {
      const approvalId = this.registerPending(serverId, tool, args, sessionId)
      return { pending: { approvalId, options: ['allow-once', 'deny'] } }
    }
    return { result: await this.executeForRoute(serverId, tool, args, options, described) }
  }

  /** R28 step 2: the allow-once retry — matched, resolved, single-use. */
  private async retryWithApproval(
    serverId: string,
    tool: string,
    args: JsonValue,
    approvalId: string,
    options: McpToolCallOptions,
    described: DescribedMcpTool,
  ): Promise<McpToolCallOutcome> {
    const record = this.pending.get(approvalId)
    const now = this.deps.clock.now()
    if (
      record === undefined ||
      record.serverId !== serverId ||
      record.tool !== tool ||
      !argsMatch(record.args, args)
    ) {
      // Lazy drop: only an actually-expired record is removed here.
      if (record !== undefined && record.expiresAt <= now) this.pending.delete(approvalId)
      throw new McpServiceError('APPROVAL_NOT_FOUND', `no matching app approval '${approvalId}'`)
    }
    if (record.expiresAt <= now) {
      this.pending.delete(approvalId)
      throw new McpServiceError('APPROVAL_NOT_FOUND', `app approval '${approvalId}' has expired`)
    }
    if (record.status === 'deny' || record.status === 'pending') {
      // Fail-closed: a not-yet-answered or denied ask never executes (R28).
      throw new McpServiceError('PERMISSION_DENIED', `app tool call '${tool}' was not allowed`)
    }
    if (record.used) {
      // Single use (R28): a consumed allow-once no longer exists for calls.
      throw new McpServiceError('APPROVAL_NOT_FOUND', `app approval '${approvalId}' was already used`)
    }
    record.used = true
    return { result: await this.executeForRoute(serverId, tool, args, options, described) }
  }

  /** R28 step 4: the same narrowing the legacy route performs. */
  private async executeForRoute(
    serverId: string,
    tool: string,
    args: JsonValue,
    options: McpToolCallOptions,
    described: DescribedMcpTool,
  ): Promise<McpToolCallResult> {
    const result = await this.deps.runtime.callTool(serverId, tool, args, callOptionsOf(options, described))
    return resultToCallResult(result)
  }

  /** Registers one ask (`app_<n>`, per-service counter; R28). */
  private registerPending(serverId: string, tool: string, args: JsonValue, sessionId: string | null): string {
    this.dropExpired()
    this.counter += 1
    const approvalId = `app_${this.counter}`
    const createdAt = this.deps.clock.now()
    this.pending.set(approvalId, {
      approvalId,
      serverId,
      tool,
      args,
      sessionId,
      status: 'pending',
      createdAt,
      expiresAt: createdAt + APP_APPROVAL_TTL_MS,
      used: false,
    })
    return approvalId
  }

  /** Expired records are dropped lazily, on any registry access (R28). */
  private dropExpired(): void {
    const now = this.deps.clock.now()
    for (const [approvalId, record] of this.pending) {
      if (record.expiresAt <= now) this.pending.delete(approvalId)
    }
  }
}
