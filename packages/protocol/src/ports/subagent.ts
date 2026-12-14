/// <reference types="node" />

import { z } from 'zod'

import { ToolErrorSchema } from '../events.js'

/**
 * Subagent port (plan R2.13): minimal shape only — start a child session,
 * wait for its outcome, cancel it. Lifecycle details (background completion
 * notes into the parent turn, concurrency limits) are R2.13's scope.
 */

export const SubagentRequestSchema = z.strictObject({
  /** Self-contained instruction for the child session. */
  prompt: z.string(),
  /** Human-readable label for activity surfaces. */
  label: z.string().optional(),
})
export type SubagentRequest = z.infer<typeof SubagentRequestSchema>

export interface SubagentWaitOptions {
  /** Aborting the signal makes this `wait` resolve `{kind:'cancelled'}`. */
  signal?: AbortSignal
}

export const SubagentOutcomeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('completed'), summary: z.string() }),
  z.strictObject({ kind: z.literal('cancelled') }),
  z.strictObject({ kind: z.literal('failed'), error: ToolErrorSchema }),
])
export type SubagentOutcome = z.infer<typeof SubagentOutcomeSchema>

/** One running child session. */
export interface SubagentRun {
  readonly id: string
  /**
   * Resolves exactly once with the final outcome. An aborted `signal`
   * resolves this call with `{kind:'cancelled'}` but does not stop the run.
   */
  wait(options?: SubagentWaitOptions): Promise<SubagentOutcome>
  /** Ask the child session to stop; idempotent. */
  cancel(): Promise<void>
}

export interface SubagentPort {
  start(request: SubagentRequest): SubagentRun
}
