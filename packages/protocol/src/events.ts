import { z } from 'zod'

import { NotificationKindSchema } from './http/system.js'
import { AccountStateSchema } from './http/account.js'
import { QuestionAnswerSchema, QuestionSchema } from './http/question.js'

/**
 * Session log events (plan §3.3): a single append-only stream per session.
 * Every frame carries `seq` (monotonic per session), `ts` (UTC ISO-8601),
 * `sessionId`, a nullable `turnId`, the literal `type` and a typed `payload`.
 *
 * Global events published outside any session (e.g. `notification.created`)
 * keep the same envelope but follow the F1.6 convention: `sessionId` is the
 * empty string `''`, `turnId` stays `null`, and `seq` is the producing
 * service's own monotonic counter, not a session log position.
 */

export const Effects = ['read', 'write', 'execute', 'network'] as const
export type Effect = (typeof Effects)[number]
const EffectSchema = z.enum(Effects)

const PartSchema = z.enum(['text', 'reasoning'])
/** Shared with the HTTP resources (S-15 Approval.options / Approval.decision). */
export const ApprovalOptionSchema = z.enum(['allow-once', 'allow-always', 'deny'])
export const DecisionSchema = z.enum(['allow-once', 'allow-always', 'deny'])
/**
 * Approval provenance (S-07 R17 / specs/hooks R15): `user` (a human
 * decision), `timeout`/`cancel` (fail-closed) and — 〔2026-12-04 补 · card
 * C34〕`hook` (a `PermissionRequest` hook auto-resolved the approval before
 * the user was consulted; supersedes the earlier "auto-resolutions record
 * `user`" freeze). Additive enum member; older frames stay valid.
 */
export const ResolvedBySchema = z.enum(['user', 'timeout', 'cancel', 'hook'])
/**
 * Approval provenance (S-07 R17): `tool` (command-style approval, the default
 * when the field is absent), `sampling` (MCP model-call request), `form`
 * (MCP elicitation) and — 〔2026-12-10 · S-07 R28〕`app` (a call initiated by
 * an MCP App through the host bridge). Optional on the wire for backwards
 * compatibility with frames recorded before S-07.
 */
export const ApprovalKinds = ['tool', 'sampling', 'form', 'app'] as const
export type ApprovalKind = (typeof ApprovalKinds)[number]
export const ApprovalKindSchema = z.enum(ApprovalKinds)
/** `approval.requested` form payload (S-07 R16): the elicitation verbatim. */
export const ApprovalFormSchema = z.strictObject({
  message: z.string(),
  requestedSchema: z.record(z.string(), z.unknown()),
})
export type ApprovalForm = z.infer<typeof ApprovalFormSchema>
/** Shared with the HTTP FileChange.status (S-15: "与 `file.changed` 的 kind 一致"). */
export const FileChangeKindSchema = z.enum(['added', 'modified', 'removed'])

/** `{code,message}` shape reused by Turn.error, Run.error and TestResult.error. */
export const ToolErrorSchema = z.object({ code: z.string(), message: z.string() })
/**
 * Token usage shape reused by Turn.usage (S-15: "与 `turn.completed` 一致").
 * 〔providers S-06 R19, 2026-12-04 补〕: the vendor-reported cache-read and
 * reasoning breakdowns are optional and zero-safe — absent when the vendor did
 * not report them (or reported zero/non-finite counts), never NaN.
 * `cachedInputTokens` is a breakdown of `inputTokens` (the vendor total already
 * includes it); `reasoningTokens` a breakdown of `outputTokens`.
 */
export const UsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  reasoningTokens: z.number().int().nonnegative().optional(),
})

/** Frame envelope: `type` stays literal so the union stays discriminable. */
function frame<L extends string, P extends z.ZodType>(type: L, payload: P) {
  return z.object({
    /** Per-session log position; global events use the producer's own counter. */
    seq: z.number().int().positive(),
    ts: z.iso.datetime(),
    /** Owning session id; global events carry the empty string `''` (F1.6). */
    sessionId: z.string(),
    turnId: z.string().nullable(),
    type: z.literal(type),
    payload,
  })
}

const SessionId = z.object({ sessionId: z.string() })
const TurnId = z.object({ turnId: z.string() })
/**
 * One element of `turn.started` input `attachments`: a bare upload id (the
 * original wire shape, still valid), or the id plus the metadata the upload
 * record already carries so the UI can label chips without a lookup.
 */
export const TurnAttachmentSchema = z.union([
  z.string(),
  z.strictObject({
    id: z.string(),
    name: z.string().optional(),
    mediaType: z.string().optional(),
  }),
])
export type TurnAttachment = z.infer<typeof TurnAttachmentSchema>
/**
 * 〔2026-12-30 补 · 安全审查, specs/turn R42 补 / specs/web R171〕turn input
 * provenance: `user` (a typed user turn — the default when absent) or
 * `notification` (a background-task completion wake started with no user
 * input). Only the wake path writes `notification`; clients cannot send it
 * (the HTTP body schema does not accept it), and the machine normalizes the
 * absent field to `user` before publishing.
 */
export const TurnOrigins = ['user', 'notification'] as const
export type TurnOrigin = (typeof TurnOrigins)[number]
export const TurnOriginSchema = z.enum(TurnOrigins)
/** `turn.started` user input: the user bubble is derived from it (§3.3). */
export const TurnInputSchema = z.strictObject({
  text: z.string(),
  attachments: z.array(TurnAttachmentSchema).optional(),
  mentions: z.array(z.string()).optional(),
  /** R42 补: provenance marker; absent reads as `user` (backwards compatible). */
  origin: TurnOriginSchema.optional(),
})
export type TurnInput = z.infer<typeof TurnInputSchema>
const MessageFields = { messageId: z.string(), part: PartSchema }
const ToolCallFields = {
  callId: z.string(),
  tool: z.string(),
  effect: EffectSchema,
  target: z.string(),
  input: z.unknown().optional(),
}

export const EventSchema = z.discriminatedUnion('type', [
  frame('session.created', SessionId),
  frame(
    'session.updated',
    SessionId.extend({ patch: z.record(z.string(), z.unknown()) }),
  ),
  // specs/projects R3 (card P1): the session's project membership, written
  // once at creation and never changed afterwards. Older logs lack the
  // frame entirely; the fold reads the absence as `projectId: null`.
  frame('session.project.set', z.object({ projectId: z.string() })),
  frame('session.deleted', SessionId),
  frame('turn.started', TurnId.extend({ input: TurnInputSchema.optional() })),
  frame(
    'turn.completed',
    TurnId.extend({ usage: UsageSchema, durationMs: z.number().int().nonnegative().optional() }),
  ),
  frame('turn.failed', TurnId.extend({ error: ToolErrorSchema })),
  frame('turn.cancelled', TurnId),
  frame(
    'turn.queued',
    TurnId.extend({
      position: z.number().int().positive(),
      text: z.string(),
    }),
  ),
  frame('message.started', z.object(MessageFields)),
  frame('message.delta', z.object({ ...MessageFields, text: z.string() })),
  frame(
    'message.completed',
    z.object({ ...MessageFields, durationMs: z.number().int().nonnegative().optional() }),
  ),
  frame('tool.call.created', z.object(ToolCallFields)),
  frame('tool.call.running', z.object(ToolCallFields)),
  frame(
    'tool.call.completed',
    z.object({
      ...ToolCallFields,
      durationMs: z.number().int().nonnegative(),
      summary: z.string(),
      output: z.unknown().optional(),
      /**
       * 〔2026-12-10 · S-07 R23〕the MCP answer's `_meta`, copied verbatim
       * from `ToolResult.meta`; dropped entirely when it exceeds 16 KiB
       * serialized. Not part of the tool_result sent to the model.
       */
      meta: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  frame(
    'tool.call.failed',
    z.object({
      ...ToolCallFields,
      durationMs: z.number().int().nonnegative(),
      error: ToolErrorSchema,
    }),
  ),
  frame(
    'approval.requested',
    z.object({
      approvalId: z.string(),
      callId: z.string(),
      title: z.string(),
      command: z.string().optional(),
      reason: z.string(),
      options: z.array(ApprovalOptionSchema),
      /** S-07 R17: absent reads as `tool` (backwards compatible). */
      kind: ApprovalKindSchema.optional(),
      /** Present for MCP elicitation (`kind:"form"`); carried verbatim. */
      form: ApprovalFormSchema.optional(),
      /**
       * 〔2026-12-10 · S-07 R28〕the App-initiated call's arguments, shown on
       * the approval card; present only for `kind:"app"`.
       */
      input: z.unknown().optional(),
    }),
  ),
  frame(
    'approval.resolved',
    z.object({
      approvalId: z.string(),
      decision: DecisionSchema,
      by: ResolvedBySchema,
    }),
  ),
  // `question.asked` carries the S-15 Question resource verbatim (§3.3).
  frame('question.asked', QuestionSchema),
  /**
   * 〔2026-12-04 补 · card C34, S-15 R42 补注 / E44〕: an answered frame
   * carries `{questionId, answer}`; a SKIPPED close frame (batch-card
   * submission or an uncovered group sibling) carries
   * `{questionId, skipped:true}` and no answer — it exists so the UI stops
   * showing "waiting" for members that closed without an answer.
   */
  frame(
    'question.answered',
    z
      .strictObject({
        questionId: z.string(),
        answer: QuestionAnswerSchema.optional(),
        skipped: z.boolean().optional(),
      })
      .refine(
        (payload) => (payload.skipped === true ? payload.answer === undefined : payload.answer !== undefined),
        'an answered frame carries an answer; a skipped close frame carries skipped:true and no answer (S-15 R42 补注)',
      ),
  ),
  frame(
    'context.compacted',
    z.object({
      summary: z.string(),
      droppedMessages: z.number().int().nonnegative(),
    }),
  ),
  frame(
    'usage.updated',
    UsageSchema.extend({ contextWindow: z.number().int().positive() }),
  ),
  frame(
    'run.updated',
    z.object({
      runId: z.string(),
      status: z.string(),
      currentStep: z.string().optional(),
    }),
  ),
  frame(
    'run.step.updated',
    z.object({
      runId: z.string(),
      stepId: z.string(),
      status: z.string(),
      output: z.unknown().optional(),
      // 〔2026-12-14 · S-10 R24〕step timestamps: `startedAt` on the running
      // frame, `finishedAt` on completed/failed; skipped frames carry neither.
      startedAt: z.iso.datetime().optional(),
      finishedAt: z.iso.datetime().optional(),
    }),
  ),
  // 〔2026-12-13 · S-10 R22〕one frame per model request a run causes that no
  // session log records, appended to the RUN log (`sessionId` = run id) as the
  // request completes — the token record the usage fold and the budget window
  // read. `modelId` appears only when the producer knows the billed model.
  frame(
    'run.usage',
    z.strictObject({
      runId: z.string(),
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
      modelId: z.string().optional(),
    }),
  ),
  frame(
    'notification.created',
    z.object({
      notificationId: z.string(),
      level: z.string(),
      // 〔2026-12-03 收尾卡〕: the producing domain when known (S-14 R13's
      // approval / runFailed producers plus `info`); legacy frames omit it
      // and consumers fall back to the title-based classification.
      kind: NotificationKindSchema.optional(),
      title: z.string(),
      body: z.string().optional(),
    }),
  ),
  frame(
    'mcp.server.updated',
    z.object({ serverId: z.string(), status: z.string() }),
  ),
  frame(
    'file.changed',
    z.object({
      path: z.string(),
      kind: FileChangeKindSchema,
      /** Lines added by this change; folders accumulate per path (S-04 R8). */
      additions: z.number().int().nonnegative(),
      /** Lines deleted by this change; `kind:"removed"` resets them (S-04 E15). */
      deletions: z.number().int().nonnegative(),
    }),
  ),
  // 〔2026-12-12 · 卡 R10〕The two global events of the account and store
  // domains (specs/account, specs/store): `sessionId` is `''`, `seq` is the
  // producing service's own counter. `account.updated` carries the whole
  // local account state; `store.changed` only names the change.
  frame('account.updated', AccountStateSchema),
  frame(
    'store.changed',
    z.object({
      kind: z.enum(['installed', 'updated', 'uninstalled']),
      packageId: z.string(),
      version: z.string().nullable(),
    }),
  ),
])

export type Event = z.infer<typeof EventSchema>
export type EventType = Event['type']

/** The 30 member schemas, exposed for tests and consumers. */
export const EventSchemas = EventSchema.options

/** Runtime list of the 28 §3.3 event types plus the two R10 globals, derived from the schemas. */
export const EventTypes: readonly EventType[] = EventSchemas.map(
  (schema) => schema.shape.type.value,
)
