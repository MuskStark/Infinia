import { z } from 'zod'

import {
  ApprovalFormSchema,
  ApprovalKindSchema,
  ApprovalOptionSchema,
  DecisionSchema,
  ResolvedBySchema,
} from '../events.js'

/**
 * Approval resource (S-15 资源字段表「Approval」) plus the request bodies for
 * resolving approvals and answering questions. The Question resource itself
 * lives in `./question.ts` — re-exported below unchanged, because it is also
 * the payload of the §3.3 `question.asked` frame. HTTP only resolves these
 * resources; asking, timeouts and cancels are server-side (R13: `by` is
 * always user/timeout/cancel, never chosen by the client).
 */

export * from './question.js'

export const ApprovalSchema = z.strictObject({
  id: z.string().startsWith('a_'),
  sessionId: z.string(),
  turnId: z.string().nullable(),
  /** Tool call id, same value as `approval.requested`. */
  callId: z.string(),
  title: z.string(),
  /** Present only for command-execution approvals. */
  command: z.string().optional(),
  /** S-07 R17: absent reads as `tool` (same default as `approval.requested`). */
  kind: ApprovalKindSchema.optional(),
  /** Present for form approvals (MCP elicitation); carried verbatim. */
  form: ApprovalFormSchema.optional(),
  /**
   * 〔2026-12-10 · S-07 R28〕the App-initiated call's arguments, displayed on
   * the approval card; present only for `kind:"app"`.
   */
  input: z.unknown().optional(),
  reason: z.string(),
  /** Same options as `approval.requested`. */
  options: z.array(ApprovalOptionSchema),
  /** The three fields below appear only after resolve. */
  decision: DecisionSchema.optional(),
  by: ResolvedBySchema.optional(),
  resolvedAt: z.iso.datetime().optional(),
})
export type Approval = z.infer<typeof ApprovalSchema>

/** POST /approvals/:id body (R12; S-07 R16 adds the optional `form`). */
export const ResolveApprovalBodySchema = z.strictObject({
  decision: DecisionSchema,
  /**
   * Form answers for `kind:"form"` approvals (MCP elicitation): flat
   * string/number/boolean values keyed by the requestedSchema properties.
   */
  form: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})
export type ResolveApprovalBody = z.infer<typeof ResolveApprovalBodySchema>

/** POST /questions/:id body — `choiceIds` and `text` need at least one (R15). */
export const AnswerQuestionBodySchema = z
  .strictObject({
    choiceIds: z.array(z.string()).optional(),
    text: z.string().optional(),
  })
  .refine(
    (body) => body.choiceIds !== undefined || body.text !== undefined,
    'at least one of choiceIds or text is required (R15)',
  )
export type AnswerQuestionBody = z.infer<typeof AnswerQuestionBodySchema>
