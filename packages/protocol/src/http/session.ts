import { z } from 'zod'

import { ListEnvelopeSchema, type ListEnvelope } from './common.js'

/**
 * Session resources (S-15 资源字段表「Session」) and the request bodies of the
 * session routes. Field-level semantics (state machines, steer/queue) live in
 * S-01/S-04; this file only fixes the HTTP contract.
 */

/** Sandbox levels (plan §3.4); the `full-access` escalation needs `confirm`. */
export const SandboxLevels = ['read-only', 'workspace-write', 'full-access'] as const
export const SandboxLevelSchema = z.enum(SandboxLevels)
export type SandboxLevel = (typeof SandboxLevels)[number]

/**
 * Reasoning effort levels (S-06 R20). Defined here — the http layer ports
 * already depend on — so the session field (S-04 R23) and
 * `ChatRequest.reasoning` (`ports/chat.ts`) share one enum without a cycle.
 */
export const ReasoningEfforts = ['minimal', 'low', 'medium', 'high'] as const
export type ReasoningEffort = (typeof ReasoningEfforts)[number]

/** Reasoning effort on the session (S-04 R23): the S-06 R20 enum; `null` = provider default. */
const ReasoningEffortField = z.enum(ReasoningEfforts).nullable()

/** Approval policies as served on Session.approvalPolicy. */
export const ApprovalPolicies = ['on-request', 'never'] as const
export const ApprovalPolicySchema = z.enum(ApprovalPolicies)
export type ApprovalPolicy = (typeof ApprovalPolicies)[number]

/**
 * Session interaction modes (S-04 R25 〔2026-12-04 补〕; design reference ZCode
 * `tool/16-plan-mode.md`): `plan` tightens the permission decision (S-03 R23,
 * write/execute denied) and adds one system-prompt line (S-01 R41). The mode
 * never loosens anything; the default is `default`.
 */
export const SessionModes = ['default', 'plan'] as const
export const SessionModeSchema = z.enum(SessionModes)
export type SessionMode = (typeof SessionModes)[number]

/** Session log fold result; the state machine itself lives in S-01. */
export const SessionStatuses = ['idle', 'running', 'awaiting-approval'] as const
export const SessionStatusSchema = z.enum(SessionStatuses)
export type SessionStatus = (typeof SessionStatuses)[number]

export const SessionSchema = z.strictObject({
  id: z.string().startsWith('s_'),
  /** May be empty; the UI falls back to a placeholder (S-15 field table). */
  title: z.string(),
  /** Model id; `null` = follow the default model. */
  model: z.string().nullable(),
  /**
   * specs/session R27〔2026-12-26 补〕: the model `task` child sessions
   * created from this session use; `null`/absent = follow the global
   * `ext.models.subagentModelId` role, then the session's own model
   * (specs/subagents R16). Never read by the session's own turns.
   */
  subagentModel: z.string().min(1).nullable().optional(),
  /** specs/economy R1: economy mode; absent/`false` = off. */
  economy: z.boolean().optional(),
  sandbox: SandboxLevelSchema,
  /** S-04 R23: the session's reasoning effort; `null`/absent = provider default. */
  reasoningEffort: ReasoningEffortField.optional(),
  /** S-04 R25: interaction mode; `default` when the fold never carried one. */
  mode: SessionModeSchema.optional(),
  approvalPolicy: ApprovalPolicySchema,
  pinned: z.boolean(),
  archived: z.boolean(),
  status: SessionStatusSchema,
  createdAt: z.iso.datetime(),
  /** Last activity time; list grouping and ordering key (R29). */
  updatedAt: z.iso.datetime(),
  /**
   * specs/projects R3 (card P1): the owning project, folded from the
   * `session.project.set` frame. Required on the wire; legacy logs without
   * the frame fold as `null` (specs/projects R8) and render in the host
   * workspace group.
   */
  projectId: z.string().nullable(),
  /**
   * specs/http R46 / specs/session R26 〔2026-12-15 补〕(card W-A): the
   * sidebar's explicit in-group sort key (consumed by specs/web R163);
   * absent = the session was never sorted.
   */
  order: z.number().optional(),
})
export type Session = z.infer<typeof SessionSchema>

/** GET /sessions — `{ items: Session[], nextCursor }`. */
export const SessionListSchema = ListEnvelopeSchema(SessionSchema)
export type SessionList = ListEnvelope<Session>

/** POST /sessions body. */
export const CreateSessionBodySchema = z.strictObject({
  title: z.string().optional(),
  model: z.string().nullable().optional(),
  /** specs/session R27: non-empty string pins, `null` follows. */
  subagentModel: z.string().min(1).nullable().optional(),
  /** specs/economy R1: boolean only — anything else is a 400. */
  economy: z.boolean().optional(),
  sandbox: SandboxLevelSchema.optional(),
  reasoningEffort: ReasoningEffortField.optional(),
  approvalPolicy: ApprovalPolicySchema.optional(),
  /**
   * specs/projects R3: the project to create the session in; absent falls
   * back to the R9 "most recently used" project. Immutable after creation.
   */
  projectId: z.string().optional(),
})
export type CreateSessionBody = z.infer<typeof CreateSessionBodySchema>

/**
 * PATCH /sessions/:id body. Setting `sandbox: "full-access"` additionally
 * requires `confirm: true`, else 403 FORBIDDEN_SANDBOX_ESCALATION (R8).
 */
export const UpdateSessionBodySchema = z.strictObject({
  title: z.string().optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  model: z.string().nullable().optional(),
  /** specs/session R27 (E27): non-empty string pins, explicit `null` follows. */
  subagentModel: z.string().min(1).nullable().optional(),
  /** specs/economy R1: boolean only — anything else is a 400. */
  economy: z.boolean().optional(),
  sandbox: SandboxLevelSchema.optional(),
  /** S-04 R23: enum value sets the effort, explicit `null` back to the default. */
  reasoningEffort: ReasoningEffortField.optional(),
  /** S-04 R25: enum value sets the interaction mode (`default`/`plan`). */
  mode: SessionModeSchema.optional(),
  approvalPolicy: ApprovalPolicySchema.optional(),
  confirm: z.boolean().optional(),
  /**
   * specs/http R46 / specs/session R26 (card W-A): the sidebar sort key; a
   * non-finite number is rejected here (400 INVALID_BODY, no frame).
   */
  order: z.number().optional(),
})
export type UpdateSessionBody = z.infer<typeof UpdateSessionBodySchema>

/** Steer/queue mode of POST …/messages (R9). */
export const SendMessageModes = ['steer', 'queue'] as const
export const SendMessageModeSchema = z.enum(SendMessageModes)
export type SendMessageMode = (typeof SendMessageModes)[number]

/** POST /sessions/:id/messages body. */
export const SendMessageBodySchema = z.strictObject({
  text: z.string(),
  /** Attachment ids previously uploaded via POST /uploads. */
  attachments: z.array(z.string()).optional(),
  mentions: z.array(z.string()).optional(),
  mode: SendMessageModeSchema.optional(),
})
export type SendMessageBody = z.infer<typeof SendMessageBodySchema>

/**
 * POST /sessions/:id/rewind body (S-01 R20, adopted into S-15): the input of
 * the new turn, identical to a send-message body minus the `mode` field —
 * rewind always starts a fresh turn, so there is nothing to steer or queue.
 */
export const RewindBodySchema = SendMessageBodySchema.omit({ mode: true })
export type RewindBody = z.infer<typeof RewindBodySchema>

/** PATCH /sessions/:id/queue/:turnId body — edit the queued text (R10). */
export const UpdateQueuedTurnBodySchema = z.strictObject({
  text: z.string(),
})
export type UpdateQueuedTurnBody = z.infer<typeof UpdateQueuedTurnBodySchema>

/**
 * POST /sessions/:id/messages/:turnId/edit body (specs/http R31, specs/web
 * R166 〔2026-12-15 补〕, card W-A): the replacement text plus the ids of
 * previously uploaded attachments that ride the resend. The edit route no
 * longer reuses the queue-edit body; `mentions` are not accepted (the R43
 * amendment keeps regenerate text-only as well).
 */
export const EditMessageBodySchema = z.strictObject({
  text: z.string(),
  /** Attachment ids previously uploaded via POST /uploads; validated like the send path. */
  attachments: z.array(z.string()).optional(),
})
export type EditMessageBody = z.infer<typeof EditMessageBodySchema>

/** POST /sessions/:id/suggest answer (specs/http R47): the next-input suggestion. */
export const SuggestResultSchema = z.strictObject({
  /** Trimmed suggestion, ≤120 characters; `''` when there is none. */
  text: z.string(),
  /** The model that answered (the quick → default chain's first resolvable). */
  modelId: z.string(),
})
export type SuggestResult = z.infer<typeof SuggestResultSchema>

/** GET /sessions/:id/preview answer (specs/http R48): the sidebar hover-preview texts. */
export const SessionPreviewSchema = z.strictObject({
  /** First user timeline text; whitespace-folded, 200 code points; `null` when absent. */
  firstUserText: z.string().nullable(),
  /** Last assistant text-part text; same folding and cap; `null` when absent. */
  lastAssistantText: z.string().nullable(),
})
export type SessionPreview = z.infer<typeof SessionPreviewSchema>
