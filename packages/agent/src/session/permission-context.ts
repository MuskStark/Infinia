import type { SessionMode } from '@infinia/v2-protocol'

import type { ApprovalPolicy, Sandbox, UserRule } from '../permission/index.js'
import { effectiveSandbox, resolveRules } from './session-wiring.js'
import type { SessionRuntime, SessionServiceOptions } from './session-wiring.js'

/**
 * R28 (S-07, card R6.4 §4): the four permission facts an App-forwarded MCP
 * tool call is judged with — the same values the tool-runner wiring resolves
 * for a model-initiated call (`createSessionRunner` / `registryRunner`): the
 * session's effective sandbox (own value, settings default, then read-only),
 * its approval policy, its user rules and its interaction mode. Exposed as
 * `SessionService.sessionPermission` for the MCP server service; `null` when
 * the session is unknown or disposed.
 */
export interface SessionPermissionContext {
  sandbox: Sandbox
  policy: ApprovalPolicy
  rules: readonly UserRule[]
  mode: SessionMode | undefined
}

/** Pure body of the accessor; an absent runtime is an unknown session. */
export function sessionPermissionContext(
  options: SessionServiceOptions,
  runtime: SessionRuntime | undefined,
): SessionPermissionContext | null {
  if (runtime === undefined) return null
  return {
    sandbox: effectiveSandbox(options, runtime.state),
    policy: runtime.state.approvalPolicy ?? 'on-request',
    rules: resolveRules(options, runtime.state.id),
    mode: runtime.state.mode ?? undefined,
  }
}

/**
 * 〔2026-12-11 修订 · 卡 R8.5〕(S-07 R28 修订): the default facts a
 * session-less App call (the tools page, `sessionId: null`) is judged with —
 * the settings default sandbox (then read-only), the `on-request` policy, no
 * user rules and no interaction mode. Exposed as
 * `SessionService.defaultPermission` next to {@link sessionPermissionContext}.
 */
export function defaultPermissionContext(options: SessionServiceOptions): SessionPermissionContext {
  return {
    sandbox: options.defaultSandbox?.() ?? 'read-only',
    policy: 'on-request',
    rules: [],
    mode: undefined,
  }
}
