import type { ApprovalResolution, JsonValue, Logger } from '@infinia/v2-protocol'

import type { HookEventOutcome } from './aggregate.js'
import { matchingHooks, runEventHooks } from './aggregate.js'
import type { HooksRuntime } from './port.js'

/**
 * The `PermissionRequest` hook (specs/hooks/SPEC.md 第二阶段 R15, card C28):
 * runs at the head of the permission broker's negotiation, BEFORE the
 * `approval.requested` frame is built, with the tool name as the matcher
 * target and the negotiated input on stdin. An aggregated `allow`
 * auto-resolves the approval as allow-once and a `deny` as deny (the hook
 * reason becomes the tool-failure suffix); `ask`, no decision or a failed
 * hook (fail-closed) leaves the negotiation untouched — the user answers as
 * today.
 */

/** Session-level context of one PermissionRequest occurrence. */
export interface PermissionHookContext {
  sessionId: string
  turnId: string
  /** Workspace root — the hook's spawn cwd (R9; '' when unbound). */
  cwd: string
  signal: AbortSignal
  log: Logger | undefined
}

/** R15/R11 fast-path check: true only when at least one definition matches. */
export function hasMatchingPermissionHooks(runtime: HooksRuntime | undefined, toolName: string): boolean {
  if (runtime === undefined) return false
  return matchingHooks(runtime.definitions, 'PermissionRequest', toolName).length > 0
}

/**
 * R15: runs the matched chain. `toolInput` is the input the negotiation
 * carries (`NegotiateCall.input`; absent for sampling/form approvals).
 */
export function runPermissionRequestHook(
  runtime: HooksRuntime,
  context: PermissionHookContext,
  toolName: string,
  toolInput: Record<string, JsonValue> | undefined,
): Promise<HookEventOutcome> {
  return runEventHooks({
    definitions: matchingHooks(runtime.definitions, 'PermissionRequest', toolName),
    port: runtime.port,
    input: {
      event: 'PermissionRequest',
      sessionId: context.sessionId,
      turnId: context.turnId,
      cwd: context.cwd,
      toolName,
      ...(toolInput === undefined ? {} : { toolInput }),
    },
    signal: context.signal,
  })
}

/** The auto-resolution the broker applies before waiting for the user (R15). */
export interface PermissionHookAuto {
  resolution: ApprovalResolution
  /** On deny: the reason suffix for the runner's PERMISSION_DENIED message. */
  denySuffix?: string
}

/**
 * R15: `allow` → allow-once (no rule persisted); `deny` → deny with the hook
 * reason as suffix; `ask`/null → no auto-resolution (the broker waits).
 * 〔2026-12-04 补 · card C34〕: the protocol's `by` gained `"hook"` — an
 * auto-resolution records it (allow and deny alike) so the UI shows the hook
 * provenance; supersedes the earlier "auto-resolutions record `user`" freeze.
 * The broker's debug log keeps its record too.
 */
export function permissionAutoResolution(outcome: HookEventOutcome): PermissionHookAuto | null {
  if (outcome.decision === 'allow') return { resolution: { decision: 'allow-once', by: 'hook' } }
  if (outcome.decision === 'deny') {
    return {
      resolution: { decision: 'deny', by: 'hook' },
      ...(outcome.reason !== undefined ? { denySuffix: ` (denied by PermissionRequest hook: ${outcome.reason})` } : {}),
    }
  }
  return null
}
