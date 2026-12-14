import type { Logger } from '@infinia/v2-protocol'

import type { HookEventOutcome, HookInputBase } from './aggregate.js'
import { lifecycleHooks, runEventHooks } from './aggregate.js'
import type { HooksRuntime } from './port.js'
import type { SystemPromptProvider } from '../turn/types.js'

/**
 * The `SessionStart` hook (specs/hooks/SPEC.md 第二阶段 R14, card C28): runs
 * ONCE per session runtime, lazily at the runtime's first system-prompt
 * render (so merely opening a session without a message spawns nothing),
 * and its `updatedInput.context` is appended to the runtime's system prompt
 * from then on — the prompt snapshot freezes the first render, so the
 * context survives every later request and a post-compaction re-render.
 * Every decision is record-only (debug log) except that context (R14).
 */

/** What the session layer knows about the runtime at hook time. */
export interface SessionStartHookContext {
  sessionId: string
  /** Workspace root — the hook's spawn cwd (R9; '' when unbound). */
  cwd: string
  /** Live turn count of the session → stdin `toolInput.turnCount` (R14). */
  turnCount(): number
  log: Logger | undefined
}

/**
 * Wraps a `SystemPromptProvider` so the matched `SessionStart` chain runs at
 * the first render and the validated `updatedInput.context` (a non-empty
 * string; anything else is ignored) is appended to every render of this
 * runtime. No hooks, no matching definitions or no inner prompt → pure
 * passthrough (R16 fast path). The hook runs exactly once per wrapper, i.e.
 * per session runtime (created / recovered / forked / rebuilt).
 */
export function withSessionStartContext(
  hooks: HooksRuntime | undefined,
  context: SessionStartHookContext,
  inner: SystemPromptProvider,
): SystemPromptProvider {
  let ran = false
  let extra: string | null = null
  return async () => {
    if (!ran) {
      ran = true
      const definitions = hooks === undefined ? [] : lifecycleHooks(hooks.definitions, 'SessionStart')
      if (hooks !== undefined && definitions.length > 0) {
        const input: HookInputBase = {
          event: 'SessionStart',
          sessionId: context.sessionId,
          turnId: '',
          cwd: context.cwd,
          toolInput: { turnCount: context.turnCount() },
        }
        const outcome = await runEventHooks({ definitions, port: hooks.port, input, signal: new AbortController().signal })
        record(context.log, outcome)
        extra = sessionStartContextOf(outcome)
        if (extra !== null) {
          context.log?.debug('session start hook context injected into the system prompt', {
            event: 'SessionStart',
            sessionId: context.sessionId,
          })
        }
      }
    }
    const text = await inner()
    if (extra === null || text === null || text === '') return text
    return `${text}\n\n${extra}`
  }
}

/**
 * R14: the record-only exception — `updatedInput.context` when it is a
 * non-empty string; every other decision/output is ignored here.
 */
export function sessionStartContextOf(outcome: HookEventOutcome): string | null {
  const context = outcome.updatedInput?.context
  return typeof context === 'string' && context.length > 0 ? context : null
}

/** The one debug record a SessionStart decision leaves behind (R16). */
function record(log: Logger | undefined, outcome: HookEventOutcome): void {
  log?.debug('hook SessionStart recorded', {
    event: 'SessionStart',
    decision: outcome.decision,
    ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
  })
}
