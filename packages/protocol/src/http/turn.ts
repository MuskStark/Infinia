import { z } from 'zod'

import { ToolErrorSchema, UsageSchema } from '../events.js'

/**
 * Turn resource (S-15 资源字段表「Turn」). The state machine lives in S-01;
 * HTTP only creates, queues, inserts and drops turns.
 */

export const TurnStatuses = [
  'queued',
  'running',
  'awaiting-approval',
  'completed',
  'failed',
  'cancelled',
] as const
export const TurnStatusSchema = z.enum(TurnStatuses)
export type TurnStatus = (typeof TurnStatuses)[number]

export const TurnSchema = z.strictObject({
  id: z.string().startsWith('t_'),
  sessionId: z.string(),
  status: TurnStatusSchema,
  /** Only while `queued`; matches `turn.queued`'s position. */
  queuePosition: z.number().int().positive().optional(),
  /** Appears after completion; same shape as `turn.completed` usage. */
  usage: UsageSchema.optional(),
  /** Only on `failed`. */
  error: ToolErrorSchema.optional(),
})
export type Turn = z.infer<typeof TurnSchema>
