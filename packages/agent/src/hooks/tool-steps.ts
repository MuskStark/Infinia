import type { JsonValue, Logger, ToolHookEvent } from '@infinia/v2-protocol'

import type { Capability } from '../permission/index.js'
import { TOOL_ERROR_CODES, validateToolInput } from '../tools/internal/execute-steps.js'
import type { Tool } from '../tools/types.js'
import { matchingHooks, runEventHooks } from './aggregate.js'
import type { HookEventOutcome, HookInputBase } from './aggregate.js'
import type { HooksRuntime } from './port.js'

/**
 * Hook steps for the tool runner pipeline (specs/hooks/SPEC.md R5–R9, card
 * C16 phase 1): the PreToolUse decision step and the record-only post-event
 * steps, extracted so `tools/runner.ts` keeps only the pipeline. Call sites
 * MUST gate on {@link hasMatchingHooks} before awaiting — an unmatched step
 * stays out of the synchronous prefix (R11).
 */

/** Session-level context of one tool call, as the runner sees it. */
export interface ToolHookContext {
  sessionId: string
  turnId: string
  /** Workspace root of the call — the hook's spawn cwd (R9). */
  cwd: string
  signal: AbortSignal
  /** Session logger; post-event decisions are recorded here (R8). */
  log: Logger
}

/** What folding a PreToolUse outcome into a validated call decides (R6/R7). */
export type AppliedPreToolUse =
  /** Hook deny → the call fails PERMISSION_DENIED before any approval (E6). */
  | { kind: 'deny'; error: { code: string; message: string } }
  /** A hook-rewritten input failed re-validation → INVALID_INPUT only (E10 反例). */
  | { kind: 'invalid'; error: { code: string; message: string } }
  /** Continue: possibly-rewritten effective input + capability of that input. */
  | { kind: 'apply'; input: unknown; capability: Capability }

/**
 * R6/R7: folds one PreToolUse outcome onto the already-validated call. A deny
 * becomes the PERMISSION_DENIED runner error carrying the hook reason; an
 * `updatedInput` is the COMPLETE replacement input and is re-normalized +
 * re-validated through the same `validateToolInput` step as the original —
 * its capability is recomputed so the permission re-decides on the new input
 * (E10). No outcome or a passthrough leaves the call untouched.
 */
export function applyPreToolUseOutcome(
  tool: Tool<unknown>,
  input: unknown,
  capability: Capability,
  outcome: HookEventOutcome | undefined,
): AppliedPreToolUse {
  if (outcome?.decision === 'deny') {
    return {
      kind: 'deny',
      error: { code: TOOL_ERROR_CODES.permissionDenied, message: hookDenialMessage(tool.name, outcome.reason) },
    }
  }
  if (outcome?.updatedInput !== undefined) {
    const revalidated = validateToolInput(tool, JSON.stringify(outcome.updatedInput))
    if (!revalidated.ok) return { kind: 'invalid', error: revalidated.error }
    return { kind: 'apply', input: revalidated.input, capability: revalidated.capability }
  }
  return { kind: 'apply', input, capability }
}

/** R5/R11 fast-path check: true only when at least one definition matches. */
export function hasMatchingHooks(
  runtime: HooksRuntime | undefined,
  event: ToolHookEvent,
  toolName: string,
): boolean {
  if (runtime === undefined) return false
  return matchingHooks(runtime.definitions, event, toolName).length > 0
}

/**
 * R5/R6: runs the PreToolUse chain for one call. `input` is the validated
 * (normalized) tool input — every hook sees this ORIGINAL input (R7), never
 * a previous hook's rewrite. The input object the zod parse produced is a
 * JSON value by construction (it came from `JSON.parse`); the narrow cast
 * only restates that for the protocol type.
 */
export function runPreToolUseHook(
  runtime: HooksRuntime,
  context: ToolHookContext,
  toolName: string,
  input: unknown,
): Promise<HookEventOutcome> {
  return runEventHooks({
    definitions: matchingHooks(runtime.definitions, 'PreToolUse', toolName),
    port: runtime.port,
    input: hookInputBase(context, 'PreToolUse', toolName, input),
    signal: context.signal,
  })
}

/**
 * R5/R8: runs the PostToolUse chain (success path) and records the net
 * decision on the session logger. Nothing else changes: the decision never
 * alters frames, results or the turn.
 */
export async function runPostToolUseHook(
  runtime: HooksRuntime,
  context: ToolHookContext,
  toolName: string,
  input: unknown,
  result: unknown,
): Promise<void> {
  const outcome = await runEventHooks({
    definitions: matchingHooks(runtime.definitions, 'PostToolUse', toolName),
    port: runtime.port,
    input: {
      ...hookInputBase(context, 'PostToolUse', toolName, input),
      toolResult: result as JsonValue,
    },
    signal: context.signal,
  })
  record(context.log, 'PostToolUse', toolName, outcome)
}

/**
 * R5/R8: runs the PostToolUseFailure chain (tool-reported error, crash or
 * timeout; never a cancellation or a pre-execution failure) and records it.
 */
export async function runPostToolUseFailureHook(
  runtime: HooksRuntime,
  context: ToolHookContext,
  toolName: string,
  input: unknown,
  error: { code: string; message: string },
): Promise<void> {
  const outcome = await runEventHooks({
    definitions: matchingHooks(runtime.definitions, 'PostToolUseFailure', toolName),
    port: runtime.port,
    input: {
      ...hookInputBase(context, 'PostToolUseFailure', toolName, input),
      error,
    },
    signal: context.signal,
  })
  record(context.log, 'PostToolUseFailure', toolName, outcome)
}

/**
 * R5/R8: the PostToolUseFailure step — record-only, and only when a
 * definition actually matches, so the await never happens otherwise (R11).
 * The context is a FACTORY so unmatched calls build nothing.
 */
export async function recordPostFailure(
  runtime: HooksRuntime | undefined,
  context: () => ToolHookContext,
  toolName: string,
  input: unknown,
  error: { code: string; message: string },
): Promise<void> {
  if (runtime === undefined || !hasMatchingHooks(runtime, 'PostToolUseFailure', toolName)) return
  await runPostToolUseFailureHook(runtime, context(), toolName, input, error)
}

/** The per-event stdin base (R9); `hookId` is filled per definition downstream. */
function hookInputBase(
  context: ToolHookContext,
  event: ToolHookEvent,
  toolName: string,
  input: unknown,
): HookInputBase {
  return {
    event,
    sessionId: context.sessionId,
    turnId: context.turnId,
    toolName,
    // The zod-validated tool input is a JSON object by construction (R9);
    // the cast restates it for the wire type.
    toolInput: input as Record<string, JsonValue>,
    cwd: context.cwd,
  }
}

/** R8: the one debug record a post-event decision leaves behind. */
function record(log: Logger, event: ToolHookEvent, toolName: string, outcome: HookEventOutcome): void {
  log.debug(`hook ${event} recorded for ${toolName}`, {
    event,
    tool: toolName,
    decision: outcome.decision,
    ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
  })
}

/** R6: the PERMISSION_DENIED developer message of a hook denial. */
export function hookDenialMessage(toolName: string, reason: string | undefined): string {
  return `permission denied for tool "${toolName}": ${reason ?? 'denied by hook'}`
}
