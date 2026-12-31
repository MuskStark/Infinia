import type { ChatMessage, Logger } from '@infinia/v2-protocol'

import type { HookEventOutcome, HookInputBase } from './aggregate.js'
import { lifecycleHooks, runEventHooks } from './aggregate.js'
import type { HooksRuntime } from './port.js'
import { buildUserMessage, withTurnOrigin } from '../turn/input-expansion.js'
import type { AttachmentLoader } from '../turn/input-expansion.js'
import type { TurnInput } from '@infinia/v2-protocol'

/**
 * Turn-level hook steps (specs/hooks/SPEC.md 第二阶段 R12/R13/R16, card C28):
 * the `UserPromptSubmit` gate before a turn's first model request and the
 * `Stop` gate before `turn.completed`. Decision aggregation and fail-closed
 * interpretation are the phase-1 ones (`runEventHooks`); this module only
 * builds the per-event stdin, applies the outcome to the turn and keeps the
 * zero-overhead fast path (R16: no match → no await, no stdin).
 */

/** Session-level context of one turn-level event occurrence. */
export interface TurnHookContext {
  sessionId: string
  turnId: string
  /** Workspace root — the hook's spawn cwd (R9; '' when unbound). */
  cwd: string
  signal: AbortSignal
  log: Logger | undefined
}

/** The `turn.failed` error a UserPromptSubmit deny produces (R12). */
export interface TurnHookDenial {
  code: 'HOOK_DENIED'
  message: string
}

/** What folding a UserPromptSubmit outcome onto the turn decides (R12). */
export type UserPromptSubmitApply =
  | { kind: 'deny'; error: TurnHookDenial }
  /** The validated replacement text (non-empty string). */
  | { kind: 'replace'; text: string }
  /** No deny, no usable replacement → keep the original input text. */
  | { kind: 'keep' }

/**
 * R12: folds the aggregated outcome onto the turn input. A deny becomes the
 * HOOK_DENIED turn failure carrying the hook reason (message falls back to
 * `denied by UserPromptSubmit hook`); an `updatedInput.text` that is a
 * non-empty string replaces the input text for this turn only — anything
 * else (missing/mistyped) is ignored (keep), never fails the turn.
 */
export function applyUserPromptSubmitOutcome(outcome: HookEventOutcome): UserPromptSubmitApply {
  if (outcome.decision === 'deny') {
    return { kind: 'deny', error: { code: 'HOOK_DENIED', message: outcome.reason ?? 'denied by UserPromptSubmit hook' } }
  }
  const text = outcome.updatedInput?.text
  if (typeof text === 'string' && text.length > 0) return { kind: 'replace', text }
  return { kind: 'keep' }
}

/** Deps of {@link appendGatedUserMessage}: turn-hook context + expansion seams. */
export interface GatedUserMessageDeps extends TurnHookContext {
  hooks: HooksRuntime | undefined
  /** The machine's working history; the user message is appended here (R12). */
  history: ChatMessage[]
  loader: AttachmentLoader | undefined
  mentionMaxBytes: number
  input: TurnInput
}

/**
 * R12: the machine's seam between `turn.started` and the first model request.
 * Returns `null` — SYNCHRONOUSLY — when no hook runtime or no definition
 * matches: the R24/R25 expansion then happened exactly as before this card
 * (the plain-text path pushes and returns inline, keeping the historical
 * timing; R16 fast path). Otherwise the promise settles with the HOOK_DENIED
 * error (deny: the history is untouched — the caller fails the turn, no
 * model request) or `null` (message appended; an `updatedInput.text`
 * replacement swaps the message's first text block, `turn.started.input`
 * keeps the original).
 */
export function appendGatedUserMessage(deps: GatedUserMessageDeps): Promise<TurnHookDenial | null> | null {
  const hooks = deps.hooks
  if (hooks === undefined || lifecycleHooks(hooks.definitions, 'UserPromptSubmit', deps.input.text).length === 0) {
    const loader = deps.loader
    if (loader === undefined) {
      // 〔2026-12-30 补 · 安全审查〕the wake turn's message carries the
      // origin marker (R42 补); a user turn's stays byte-identical.
      deps.history.push(withTurnOrigin({ role: 'user', content: [{ type: 'text', text: deps.input.text }] }, deps.input))
      return null
    }
    return buildUserMessage(deps.input, loader, deps.mentionMaxBytes, deps.sessionId).then((message) => {
      deps.history.push(message)
      return null
    })
  }
  return runGated(deps, hooks)
}

/** The matched (async) continuation of {@link appendGatedUserMessage}. */
async function runGated(deps: GatedUserMessageDeps, hooks: HooksRuntime): Promise<TurnHookDenial | null> {
  const message = await buildUserMessage(deps.input, deps.loader, deps.mentionMaxBytes, deps.sessionId)
  const outcome = await runEventHooks({
    definitions: lifecycleHooks(hooks.definitions, 'UserPromptSubmit', deps.input.text),
    port: hooks.port,
    input: { ...baseInput(deps, 'UserPromptSubmit'), toolInput: { text: deps.input.text } },
    signal: deps.signal,
  })
  record(deps.log, 'UserPromptSubmit', deps.turnId, outcome)
  const applied = applyUserPromptSubmitOutcome(outcome)
  if (applied.kind === 'deny') return applied.error
  if (applied.kind === 'replace') {
    const first = message.content[0]
    if (first?.type === 'text') {
      message.content[0] = { type: 'text', text: applied.text }
      deps.log?.debug('user prompt submit hook replaced the input text', {
        event: 'UserPromptSubmit',
        sessionId: deps.sessionId,
        turnId: deps.turnId,
      })
    }
  }
  deps.history.push(message)
  return null
}

/** Deps of {@link gateTurnCompletion}; `completed`/`cancelled` stay generic so
 * the machine hands its own termination values in without a hooks→turn import. */
export interface StopGateDeps<T> extends TurnHookContext {
  hooks: HooksRuntime | undefined
  /** The active turn record; `stopContinued` marks the one honored deny (R13). */
  active: { stopContinued: boolean }
  history: ChatMessage[]
  completed: T
  cancelled: T
}

/**
 * R13: the Stop gate, called when the turn is about to complete normally.
 * Runs the matched chain each time (the second completion's deny completes),
 * honors a deny-with-reason at most once per turn by pushing the
 * `<system-reminder>` user message and re-driving the turn; an aborted
 * signal (cancel / wall clock) settles as the caller's cancelled value.
 */
export async function gateTurnCompletion<T>(deps: StopGateDeps<T>, redrive: () => Promise<T>): Promise<T> {
  const hooks = deps.hooks
  const definitions = hooks === undefined ? [] : lifecycleHooks(hooks.definitions, 'Stop')
  if (hooks === undefined || definitions.length === 0) return deps.completed
  if (deps.signal.aborted) return deps.cancelled
  const outcome = await runEventHooks({ definitions, port: hooks.port, input: baseInput(deps, 'Stop'), signal: deps.signal })
  record(deps.log, 'Stop', deps.turnId, outcome)
  if (deps.signal.aborted) return deps.cancelled
  if (outcome.decision === 'deny' && outcome.reason !== undefined && !deps.active.stopContinued) {
    deps.active.stopContinued = true
    deps.history.push(stopReminderMessage(outcome.reason))
    deps.log?.debug('stop hook continuation scheduled', { event: 'Stop', sessionId: deps.sessionId, turnId: deps.turnId })
    return redrive()
  }
  return deps.completed
}

/** The exact user-side reminder message of an honored Stop deny (R13). */
export function stopReminderMessage(reason: string): ChatMessage {
  return {
    role: 'user',
    content: [{ type: 'text', text: `<system-reminder>The Stop hook asked to continue: ${reason}</system-reminder>` }],
  }
}

/** The per-event stdin base (R9 公共字段); `hookId` is filled per definition downstream. */
function baseInput(deps: TurnHookContext, event: 'UserPromptSubmit' | 'Stop'): HookInputBase {
  return { event, sessionId: deps.sessionId, turnId: deps.turnId, cwd: deps.cwd }
}

/** The one debug record a turn-level decision leaves behind (R16). */
function record(log: Logger | undefined, event: 'UserPromptSubmit' | 'Stop', turnId: string, outcome: HookEventOutcome): void {
  log?.debug(`hook ${event} recorded`, {
    event,
    turnId,
    decision: outcome.decision,
    ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
  })
}
