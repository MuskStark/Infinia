import { z } from 'zod'

import type { SessionMode } from '@infinia/v2-protocol'

import type { Tool, ToolContext, ToolResult } from '../types.js'
import { PLAN_MODE_ERROR_CODES, PLAN_MODE_PROMPT_LINE } from './port.js'
import type { SessionModePort, SessionModePortSource } from './port.js'

export { PLAN_MODE_ERROR_CODES, PLAN_MODE_PROMPT_LINE } from './port.js'
export type { SessionModePort, SessionModePortSource } from './port.js'

/**
 * Plan-mode provider tools (specs/tools/builtin.md enter/exit-plan-mode
 * 〔2026-12-04 补〕; design reference ZCode
 * `apps/zcode-cli/docs/design/v2/tool/16-plan-mode.md` — the design is taken,
 * the code is written fresh): `enter-plan-mode` flips the session to `plan`
 * for read-only research, `exit-plan-mode` presents the plan and restores
 * `default` once approved. Both are ordinary tool calls (`tool.call.*`
 * frames); the mode change itself rides the injected {@link SessionModePort}
 * — a session patch through the host's normal append→publish path, never a
 * direct edit of the session resource. Neither tool declares
 * `concurrentSafe`: a mode change must run serially (R38 default branch).
 */

/** Error helper matching the tools/result conventions (`CODE: message`). */
function toolError(code: string, message: string): ToolResult {
  return { ok: false, error: { code, message } }
}

/** Runs a port operation, mapping any failure onto the tool's coded errors. */
async function withPort(
  source: SessionModePortSource | undefined,
  ctx: ToolContext,
  run: (port: SessionModePort) => Promise<ToolResult>,
): Promise<ToolResult> {
  if (source === undefined) {
    return toolError(
      PLAN_MODE_ERROR_CODES.unavailable,
      'no session mode port is wired into this session (configuration error)',
    )
  }
  try {
    return await run(source.portFor(ctx.sessionId))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return toolError(PLAN_MODE_ERROR_CODES.setFailed, `session mode change failed: ${reason}`)
  }
}

// --- enter-plan-mode -----------------------------------------------------------

export const enterPlanModeInputSchema = z.strictObject({})

export type EnterPlanModeInput = z.infer<typeof enterPlanModeInputSchema>

export function createEnterPlanModeTool(source?: SessionModePortSource): Tool<EnterPlanModeInput> {
  return {
    name: 'enter-plan-mode',
    description:
      'Enter plan mode: research the task with read-only tools, then present an implementation plan with exit-plan-mode.',
    inputSchema: enterPlanModeInputSchema,
    // builtin.md: read+workspace — allowed in every sandbox (read-only
    // sessions may plan too); the mode change is not a workspace write.
    capability: { effect: 'read', scope: 'workspace' },
    target: () => 'plan mode',
    summarize: (output) =>
      typeof output === 'object' && output !== null && (output as { message?: unknown }).message === 'already in plan mode'
        ? 'already in plan mode'
        : 'entered plan mode',
    execute: (input: EnterPlanModeInput, ctx: ToolContext) =>
      withPort(source, ctx, async (port) => {
        const previousMode = port.get()
        if (previousMode === 'plan') {
          return { ok: true, output: { previousMode, mode: 'plan', message: 'already in plan mode' } }
        }
        await port.set('plan')
        return { ok: true, output: { previousMode, mode: 'plan', message: 'plan mode active' } }
      }),
  }
}

// --- exit-plan-mode ------------------------------------------------------------

export const exitPlanModeInputSchema = z.strictObject({
  /** The complete plan the user approves; this exact text is the approval card body. */
  plan: z.string().min(1).max(20_000),
})

export type ExitPlanModeInput = z.infer<typeof exitPlanModeInputSchema>

export function createExitPlanModeTool(source?: SessionModePortSource): Tool<ExitPlanModeInput> {
  return {
    name: 'exit-plan-mode',
    description:
      'Present your complete implementation plan for approval; once approved the session leaves plan mode and you may implement it.',
    inputSchema: exitPlanModeInputSchema,
    // builtin.md: write+outside — the write cell that asks under the normal
    // workspace-write default; the S-03 R23 plan gate exempts this one tool.
    capability: { effect: 'write', scope: 'outside' },
    target: () => 'plan mode',
    summarize: () => 'plan approved; mode restored to default',
    execute: (input: ExitPlanModeInput, ctx: ToolContext) =>
      withPort(source, ctx, async (port) => {
        // R15〔2026-12-04 补 · card C34〕: a task child that inherited its
        // parent's plan mode cannot leave it — a coded refusal before any
        // patch or approval (builtin.md exit-plan-mode 错误码).
        if (port.locked === true) {
          return toolError(PLAN_MODE_ERROR_CODES.locked, 'a child session cannot exit plan mode')
        }
        const previousMode = port.get()
        await port.set('default')
        return {
          ok: true,
          output: { plan: input.plan, previousMode, mode: 'default', message: 'plan approved; mode restored to default' },
        }
      }),
  }
}

// --- prompt seam ----------------------------------------------------------------

/**
 * R41: wraps a per-session system prompt provider so the plan line is
 * appended while the session's folded mode is `plan` (the wrapper reads the
 * mode at render time; the R33 snapshot's cache key gains the session mode
 * so a flip re-renders exactly once — see `machine-builder.ts`).
 */
export async function withPlanModePromptLine(
  base: () => string | null | Promise<string | null>,
  mode: () => SessionMode | null,
): Promise<string | null> {
  const text = (await base()) ?? null
  if (mode() !== 'plan') return text
  return text === null || text === '' ? PLAN_MODE_PROMPT_LINE : `${text}\n${PLAN_MODE_PROMPT_LINE}`
}
