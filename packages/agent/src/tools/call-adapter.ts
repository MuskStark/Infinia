import type { EventType } from '@infinia/v2-protocol'

import type { UserRule } from '../permission/rules.js'

import type { ToolCallEvent, ToolCallRunContext, ToolCallRunner } from '../turn/tool-runner.js'
import type { ToolRunnerDeps, ToolRunBase } from './runner.js'
import { runToolCall } from './runner.js'

/**
 * The R1.4 seam adapter (S-02, card R1.7): adapts the machine's already-
 * assembled call shape onto {@link runToolCall}. Frames go out live through
 * `context.emit`; terminal `tool.call.*` frames are suppressed once the
 * signal has aborted — the settled outcome still carries the CANCELLED error
 * for the machine to backfill (S-02 E10/R11, R17). Split out of `runner.ts`
 * for the 500-line rule; the runner re-exports it unchanged.
 */

/** The runner options: the fixed pipeline deps plus the live turn context. */
export interface ToolCallRunnerOptions {
  deps: ToolRunnerDeps
  /** Session-level context of the current turn (ids, roots, signal, log). */
  base: () => ToolRunBase
  /** S-03 R12: lands the rule of an `allow-always` approval in the project table. */
  persistRule?: ((rule: UserRule) => Promise<void>) | undefined
}

/** Terminal `tool.call.*` frames the machine handles itself post-cancel. */
function isTerminalToolCall(type: EventType): boolean {
  return type === 'tool.call.completed' || type === 'tool.call.failed'
}

export function createToolCallRunner(options: ToolCallRunnerOptions): ToolCallRunner {
  return {
    run: async (call: { callId: string; name: string; arguments: Record<string, unknown> }, context: ToolCallRunContext) => {
      const outcome = await runToolCall(
        { callId: call.callId, tool: call.name, argumentsText: JSON.stringify(call.arguments) },
        options.base(),
        {
          ...options.deps,
          emit: (event) => {
            if (context.signal.aborted && isTerminalToolCall(event.type)) return
            context.emit({ type: event.type, payload: event.payload } as ToolCallEvent)
          },
        },
      )
      if (outcome.rule !== undefined) await options.persistRule?.(outcome.rule)
      return { result: outcome.result, content: outcome.toolResult.content }
    },
  }
}
