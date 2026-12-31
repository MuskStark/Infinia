import { z } from 'zod'

import type { Capability } from '../../permission/index.js'

import { toolError, toolOutput } from '../files/internal/paths.js'
import type { Tool, ToolContext, ToolResult } from '../types.js'
import { subagentDefaultToolNames, subagentToolViolations } from './runner.js'
import type { SubagentRunner, SubagentToolInfo } from './runner.js'

// Port types re-exported so package consumers reach the whole subagent seam
// from one module (`packages/agent/src/index.ts` names them from here).
export type { SubagentRunInput, SubagentRunResult, SubagentRunner, SubagentToolInfo } from './runner.js'
export { SUBAGENT_FORBIDDEN_TOOLS, subagentDefaultToolNames, subagentToolViolations } from './runner.js'

/**
 * task tool (specs/subagents/SPEC.md, card C15): delegate a bounded piece of
 * work to a foreground child agent and return its final answer as the tool
 * result. Everything host-side lives behind the injected `SubagentRunner`
 * port — this module is pure orchestration: schema, dynamic capability,
 * name validation and the result text composition (truncation + the
 * `child session:` line).
 */

/** Tool error codes (SPEC.md R8; INVALID_INPUT comes from the runner). */
export const SUBAGENT_ERROR_CODES = {
  invalidTools: 'SUBAGENT_INVALID_TOOLS',
  failed: 'SUBAGENT_FAILED',
  cancelled: 'SUBAGENT_CANCELLED',
  limit: 'SUBAGENT_LIMIT',
} as const

/** Model-visible budget of the child's final text before truncation (R6). */
export const SUBAGENT_RESULT_TEXT_LIMIT = 20_000

/** Child sessions are ordinary sessions marked by this title prefix (R11). */
export const SUBAGENT_TITLE_PREFIX = '[task] '

/** Fallback title/target source: trimmed first line capped at 40 code points. */
export const SUBAGENT_TITLE_MAX_CHARS = 40

/** Fixed body line when the child completed without any assistant text (R6). */
export const SUBAGENT_EMPTY_TEXT = '(the child agent returned no final text)'

export const taskInputSchema = z.strictObject({
  /** The self-contained task text for the child session (1..20000 chars). */
  prompt: z.string().min(1).max(20_000),
  /** Allowed tool names; omitted → all read-only non-forbidden tools (R3). */
  tools: z.array(z.string().min(1).max(200)).max(64).optional(),
  /** Child model-round budget (R10). */
  maxTurns: z.number().int().min(1).max(10).default(3),
  /** Display title for activity surfaces and the child session (R4/R11). */
  title: z.string().min(1).max(200).optional(),
})

export type TaskInput = z.output<typeof taskInputSchema>

/**
 * R4/R11 shared default title: the prompt's first line, trimmed, capped at 40
 * code points (same 口径 as the session auto-title, specs/turn/SPEC.md R27).
 */
export function subagentDefaultTitle(prompt: string): string {
  const firstLine = (prompt.split('\n')[0] ?? '').trim()
  const chars = Array.from(firstLine)
  return chars.length <= SUBAGENT_TITLE_MAX_CHARS ? firstLine : chars.slice(0, SUBAGENT_TITLE_MAX_CHARS).join('')
}

/** The child session title (R11): the `[task] ` prefix plus the given title. */
export function subagentSessionTitle(title: string | undefined, prompt: string): string {
  return `${SUBAGENT_TITLE_PREFIX}${title ?? subagentDefaultTitle(prompt)}`
}

/**
 * R2 dynamic capability: read-only delegation relaxes the static
 * read+outside to read+workspace (allow outright under every sandbox);
 * anything else — write/network tools, unknown names (fail closed), an empty
 * catalog — keeps read+outside, the least privileged declaration that still
 * asks for approval under the default workspace-write sandbox.
 */
function capabilityFor(tools: readonly string[] | undefined, catalog: readonly SubagentToolInfo[]): Capability {
  const names = tools ?? subagentDefaultToolNames(catalog)
  const effects = new Map(catalog.map((info) => [info.name, info.effect]))
  const allRead = names.every((name) => effects.get(name) === 'read')
  return allRead ? { effect: 'read', scope: 'workspace' } : { effect: 'read', scope: 'outside' }
}

/** R6: the model-visible text budget; over the limit, head + marker. */
function truncateResultText(text: string): string {
  return text.length > SUBAGENT_RESULT_TEXT_LIMIT
    ? `${text.slice(0, SUBAGENT_RESULT_TEXT_LIMIT)}… [truncated]`
    : text
}

async function executeTask(
  runner: SubagentRunner,
  input: TaskInput,
  ctx: ToolContext,
): Promise<ToolResult> {
  const catalog = runner.catalog()
  const tools = input.tools ?? subagentDefaultToolNames(catalog)

  // R3: unknown or forbidden names never reach the port (R8 code, message
  // names every offender in input order).
  const violations = subagentToolViolations(tools, catalog)
  if (violations.length > 0) {
    return toolError(
      SUBAGENT_ERROR_CODES.invalidTools,
      `unknown or not allowed for a child agent: ${violations.join(', ')}`,
    )
  }

  // R9: a child signal linked to the turn signal — aborting the turn aborts
  // the delegation even while the port is still settling. First settle wins.
  const child = new AbortController()
  const cancelled = new Promise<'cancel'>((resolve) => {
    if (ctx.signal.aborted) {
      resolve('cancel')
      return
    }
    ctx.signal.addEventListener('abort', () => { resolve('cancel') }, { once: true })
  })
  const abortChild = (): void => { child.abort(ctx.signal.reason) }
  if (ctx.signal.aborted) abortChild()
  else ctx.signal.addEventListener('abort', abortChild, { once: true })

  try {
    const outcome = await Promise.race([
      runner
        .run(
          {
            prompt: input.prompt,
            tools,
            maxTurns: input.maxTurns,
            parentSessionId: ctx.sessionId,
            ...(input.title === undefined ? {} : { title: input.title }),
          },
          child.signal,
        )
        .then((result) => ({ kind: 'run' as const, result })),
      cancelled.then((kind) => ({ kind })),
    ])
    if (outcome.kind === 'cancel') {
      return toolError(SUBAGENT_ERROR_CODES.cancelled, 'the task call was cancelled before the child agent finished')
    }
    if (!outcome.result.ok) {
      return toolError(outcome.result.code, outcome.result.message)
    }
    // S-10 R22〔2026-12-13 补〕: the child turn's spend rides the context's
    // usage sink when one is bound (a run's engine → `run.usage` frames);
    // session contexts carry none — the child session's own log already
    // records the spend there.
    ctx.reportUsage?.({
      inputTokens: outcome.result.usage.inputTokens,
      outputTokens: outcome.result.usage.outputTokens,
      ...(outcome.result.modelId !== undefined ? { modelId: outcome.result.modelId } : {}),
    })
    const body = outcome.result.text.trim() === '' ? SUBAGENT_EMPTY_TEXT : outcome.result.text
    return toolOutput({
      text: `${truncateResultText(body)}\nchild session: ${outcome.result.sessionId}`,
      sessionId: outcome.result.sessionId,
      // R17〔2026-12-26 补〕: the child's effective model and its cost ride
      // the output so the task card can show both; `cost: null` is kept (a
      // model without a price), an absent field stays absent.
      ...(outcome.result.modelId === undefined ? {} : { model: outcome.result.modelId }),
      ...(outcome.result.cost === undefined ? {} : { cost: outcome.result.cost }),
    })
  } finally {
    ctx.signal.removeEventListener('abort', abortChild)
  }
}

/**
 * The task tool (SPEC.md §接口): static capability read+outside — the least
 * privileged declaration that still asks for approval under the default
 * sandbox when the delegation may write — with the R2 dynamic relaxation.
 */
export function createSubagentTool(runner: SubagentRunner): Tool<TaskInput> {
  return {
    name: 'task',
    description:
      'Delegate a bounded piece of work to a child agent: it runs in its own session with the requested tools and turn budget, and the result is the child\'s final answer plus its session id.',
    inputSchema: taskInputSchema,
    capability: { effect: 'read', scope: 'outside' },
    capabilityOf: (input) => capabilityFor(input.tools, runner.catalog()),
    execute: (input: TaskInput, ctx: ToolContext) => executeTask(runner, input, ctx),
    target: (input) => input.title ?? subagentDefaultTitle(input.prompt),
    summarize: (output) => {
      const record = typeof output === 'object' && output !== null ? (output as Record<string, unknown>) : {}
      const sessionId = typeof record.sessionId === 'string' ? record.sessionId : ''
      const text = typeof record.text === 'string' ? record.text : ''
      return `delegated to child session ${sessionId.slice(0, 24)} (${text.length} chars)`
    },
  }
}
