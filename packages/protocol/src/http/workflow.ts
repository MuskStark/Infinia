import { z } from 'zod'

import { ToolErrorSchema } from '../events.js'

import { ListEnvelopeSchema, type ListEnvelope } from './common.js'
import { SandboxLevelSchema } from './session.js'
import { WorkflowGraphSchema } from './workflow-graph.js'

/**
 * Workflow, workflow template, run and schedule resources (S-15 资源字段表
 * 「Attachment / Workflow / WorkflowTemplate / Run / Schedule」). State machines
 * live in S-10/S-11; `graph` carries the S-10 graph shape
 * (`./workflow-graph.js`), while run `input` and schedule `input` pass through
 * as opaque JSON values.
 */

/** JSON passthrough for Run.input, Schedule.input, step output and the lenient import document. */
export const JsonValueSchema = z.json()
export type JsonValue = z.output<typeof JsonValueSchema>

export const WorkflowSchema = z.strictObject({
  id: z.string().startsWith('w_'),
  name: z.string(),
  /** Optional list-row blurb (ui-workflow R1); absent renders a placeholder. */
  description: z.string().optional(),
  /** S-10 graph model (`./workflow-graph.js`); semantic validity is compile-time. */
  graph: WorkflowGraphSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type Workflow = z.infer<typeof WorkflowSchema>

/** GET /workflows — `{ items: Workflow[], nextCursor }`. */
export const WorkflowListSchema = ListEnvelopeSchema(WorkflowSchema)
export type WorkflowList = ListEnvelope<Workflow>

export const WorkflowTemplateSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** Same structure as Workflow.graph. */
  graph: WorkflowGraphSchema,
})
export type WorkflowTemplate = z.infer<typeof WorkflowTemplateSchema>

/** GET /workflows/templates — `{ items: WorkflowTemplate[], nextCursor }`. */
export const WorkflowTemplateListSchema = ListEnvelopeSchema(WorkflowTemplateSchema)
export type WorkflowTemplateList = ListEnvelope<WorkflowTemplate>

export const RunStatuses = [
  'running',
  'awaiting-approval',
  'completed',
  'failed',
  'cancelled',
] as const
export const RunStatusSchema = z.enum(RunStatuses)
export type RunStatus = (typeof RunStatuses)[number]

export const RunStepStatuses = ['pending', 'running', 'completed', 'failed', 'skipped'] as const
export const RunStepStatusSchema = z.enum(RunStepStatuses)
export type RunStepStatus = (typeof RunStepStatuses)[number]

/**
 * Where a run came from (S-10 StorePort record / S-11 审计): manual start,
 * scheduler delivery, the `workflow` tool or a webhook delivery
 * (S-11 R17〔2026-12-14 补〕).
 */
export const RunTriggers = ['manual', 'schedule', 'tool', 'webhook'] as const
export const RunTriggerSchema = z.enum(RunTriggers)
export type RunTrigger = (typeof RunTriggers)[number]

/**
 * One compiled step of a run (S-10 R24〔2026-12-14 补〕): `startedAt` is
 * written when the step enters `running`, `finishedAt` on `completed`/`failed`;
 * `skipped` and never-started steps carry neither. Both are ISO datetimes.
 */
export const RunStepSchema = z.strictObject({
  stepId: z.string(),
  status: RunStepStatusSchema,
  output: JsonValueSchema.optional(),
  startedAt: z.iso.datetime().optional(),
  finishedAt: z.iso.datetime().optional(),
})
export type RunStep = z.infer<typeof RunStepSchema>

export const RunSchema = z.strictObject({
  id: z.string().startsWith('r_'),
  workflowId: z.string(),
  status: RunStatusSchema,
  /** Permission level of every tool step (S-10 R19); absent = settings default. */
  sandbox: SandboxLevelSchema.optional(),
  /** What started the run (S-10 记录字段 / S-11 审计). */
  trigger: RunTriggerSchema.optional(),
  /** Set on runs created by `POST /runs/:id/resume`; points at the failed source run (S-11 R14). */
  resumedFrom: z.string().optional(),
  /** Passed in at start time. */
  input: JsonValueSchema.optional(),
  steps: z.array(RunStepSchema),
  /** Only on `failed`. */
  error: ToolErrorSchema.optional(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().optional(),
})
export type Run = z.infer<typeof RunSchema>

/** GET /workflows/:id/runs — `{ items: Run[], nextCursor }`. */
export const RunListSchema = ListEnvelopeSchema(RunSchema)
export type RunList = ListEnvelope<Run>

/**
 * Schedule trigger, validated per `kind` (S-15: "按 kind 校验必带项").
 * `time` is `HH:mm` (daily/weekly), `weekday` 0–6 (weekly), `at` an ISO
 * datetime (once).
 */
export const ScheduleTriggerSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('interval'), intervalSeconds: z.number().positive() }),
  z.strictObject({ kind: z.literal('cron'), cronExpr: z.string() }),
  z.strictObject({ kind: z.literal('daily'), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
  z.strictObject({
    kind: z.literal('weekly'),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    weekday: z.number().int().min(0).max(6),
  }),
  z.strictObject({ kind: z.literal('once'), at: z.iso.datetime() }),
])
export type ScheduleTrigger = z.infer<typeof ScheduleTriggerSchema>

export const ScheduleSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  trigger: ScheduleTriggerSchema,
  workflowId: z.string(),
  /** Passed through to the run. */
  input: JsonValueSchema.optional(),
  /** Permission level handed to delivered runs (S-11 概念); absent = settings default. */
  sandbox: SandboxLevelSchema.optional(),
  /**
   * Derived read-only projection of the scheduler's persisted next-fire time
   * (S-11 下次触发): recomputed by the service, never accepted from clients;
   * absent while disabled or expired.
   */
  nextFireAt: z.iso.datetime().optional(),
  enabled: z.boolean(),
})
export type Schedule = z.infer<typeof ScheduleSchema>

/** GET /schedules — `{ items: Schedule[], nextCursor }`. */
export const ScheduleListSchema = ListEnvelopeSchema(ScheduleSchema)
export type ScheduleList = ListEnvelope<Schedule>

/** POST /workflows body — `graph` optional on create (S-15 route table). */
export const CreateWorkflowBodySchema = z.strictObject({
  name: z.string(),
  /** Optional list-row blurb (ui-workflow R1); empty string stores as absent. */
  description: z.string().optional(),
  graph: WorkflowGraphSchema.optional(),
})
export type CreateWorkflowBody = z.infer<typeof CreateWorkflowBodySchema>

/**
 * PUT /workflows/:id body 〔2026-12-15 补 · 卡 W6〕: a whole replace, so an
 * absent `description` clears the saved one; empty string stores as absent
 * (ui-workflow R1「—」placeholder, R18 说明随保存写回).
 */
export const UpdateWorkflowBodySchema = z.strictObject({
  name: z.string(),
  description: z.string().optional(),
  graph: WorkflowGraphSchema,
})
export type UpdateWorkflowBody = z.infer<typeof UpdateWorkflowBodySchema>

/**
 * Exported `.ipk` document (S-10 文档格式): the wire body of
 * `POST /workflows/import`. `kind`/`specVersion` are deliberately lenient
 * (any string / number, both optional) so an incompatible envelope survives
 * shape validation and the route's version gate answers 422
 * `UNPROCESSABLE_WORKFLOW_INVALID` (S-10 R18) instead of 400. The same leniency
 * applies to `graph`: it accepts the S-10 shape (`WorkflowGraphSchema`) *or*
 * any JSON value, so acceptance on the wire is unchanged — clients just get a
 * typed `graph` branch for the documents they build.
 */
export const WorkflowDocumentSchema = z.strictObject({
  kind: z.string().optional(),
  specVersion: z.number().optional(),
  name: z.string(),
  exportedAt: z.iso.datetime().optional(),
  graph: z.union([WorkflowGraphSchema, JsonValueSchema]),
})
export type WorkflowDocument = z.infer<typeof WorkflowDocumentSchema>

/**
 * `POST /workflows/import` payload after the envelope gate (R21):
 * the `{name, graph}` subset handed to the service (S-15 路由表,
 * ui-workflow E5). The wire document (`WorkflowDocumentSchema` above) stays
 * lenient so foreign envelopes answer 422; the handed-on graph is the S-10
 * shape.
 */
export const ImportWorkflowBodySchema = z.strictObject({
  name: z.string(),
  graph: WorkflowGraphSchema,
})
export type ImportWorkflowBody = z.infer<typeof ImportWorkflowBodySchema>

/** POST /workflows/:id/runs body — `sandbox` defaults to `chat.defaultSandbox` (S-10 R19). */
export const StartRunBodySchema = z.strictObject({
  input: JsonValueSchema.optional(),
  sandbox: SandboxLevelSchema.optional(),
})
export type StartRunBody = z.infer<typeof StartRunBodySchema>

/**
 * `PATCH /schedules/:id` body (S-11 R19〔2026-12-14 修订〕): a partial update
 * of `name` / `trigger` / `workflowId` / `input` / `sandbox` / `enabled` —
 * at least one key must be present (the refine issue surfaces as
 * `INVALID_BODY`). Any change recomputes `nextFireAt` (server side).
 */
export const UpdateScheduleBodySchema = z
  .strictObject({
    name: z.string().optional(),
    trigger: ScheduleTriggerSchema.optional(),
    workflowId: z.string().optional(),
    input: JsonValueSchema.optional(),
    sandbox: SandboxLevelSchema.optional(),
    enabled: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'the update body must carry at least one of name/trigger/workflowId/input/sandbox/enabled',
  })
export type UpdateScheduleBody = z.infer<typeof UpdateScheduleBodySchema>

/**
 * `POST /runs/:id/resume` body (S-11 R13/R14): omitting `fromStepId` resumes
 * from the source run's failed step; an unknown step id is `RESUME_CONFLICT`.
 */
export const ResumeRunBodySchema = z.strictObject({
  fromStepId: z.string().optional(),
})
export type ResumeRunBody = z.infer<typeof ResumeRunBodySchema>

/** POST /schedules body (first tier: create only, no config-update route). */
export const CreateScheduleBodySchema = z.strictObject({
  name: z.string(),
  trigger: ScheduleTriggerSchema,
  workflowId: z.string(),
  input: JsonValueSchema.optional(),
  /** Handed to delivered runs (S-11); absent = settings default. */
  sandbox: SandboxLevelSchema.optional(),
  enabled: z.boolean().optional(),
})
export type CreateScheduleBody = z.infer<typeof CreateScheduleBodySchema>

/**
 * Webhook trigger resource (S-11 R17〔2026-12-14 补〕): an inbound HTTPS hook
 * that starts one run per accepted delivery. `secret` appears in answers only
 * at creation and rotation (`POST /webhooks` / `POST /webhooks/:id/rotate`);
 * every other answer omits it. `publicUrl` is the inbound URL
 * (`<publicBaseUrl>/api/v1/hooks/:id`).
 */
export const WebhookTriggerSchema = z.strictObject({
  id: z.string().startsWith('wh_'),
  name: z.string(),
  workflowId: z.string(),
  /** Passed through to the delivered run as its `input`. */
  input: JsonValueSchema.optional(),
  /** Permission level handed to delivered runs (S-11); absent = settings default. */
  sandbox: SandboxLevelSchema.optional(),
  enabled: z.boolean(),
  /** Plaintext only in the create/rotate answers (S-11 R17). */
  secret: z.string().optional(),
  publicUrl: z.string(),
  createdAt: z.iso.datetime(),
})
export type WebhookTrigger = z.infer<typeof WebhookTriggerSchema>

/** GET /webhooks — `{ items: WebhookTrigger[], nextCursor }`. */
export const WebhookListSchema = ListEnvelopeSchema(WebhookTriggerSchema)
export type WebhookList = ListEnvelope<WebhookTrigger>

/** POST /webhooks body — `enabled` defaults to true server-side. */
export const CreateWebhookBodySchema = z.strictObject({
  name: z.string(),
  workflowId: z.string(),
  input: JsonValueSchema.optional(),
  sandbox: SandboxLevelSchema.optional(),
  enabled: z.boolean().optional(),
})
export type CreateWebhookBody = z.infer<typeof CreateWebhookBodySchema>

/** PUT /webhooks/:id body — whole replace of the mutable fields (S-11 R17). */
export const UpdateWebhookBodySchema = z.strictObject({
  name: z.string(),
  workflowId: z.string(),
  input: JsonValueSchema.optional(),
  sandbox: SandboxLevelSchema.optional(),
  enabled: z.boolean(),
})
export type UpdateWebhookBody = z.infer<typeof UpdateWebhookBodySchema>

/**
 * One webhook delivery record (S-11 R18〔2026-12-14 补〕): the audit of one
 * inbound `POST /hooks/:id` request. `reason` is the error code of a rejected
 * delivery; `runId` is set on accepted ones.
 */
export const DeliverySchema = z.strictObject({
  id: z.string(),
  at: z.iso.datetime(),
  status: z.enum(['accepted', 'rejected']),
  reason: z.string().optional(),
  runId: z.string().optional(),
})
export type Delivery = z.infer<typeof DeliverySchema>

/** GET /webhooks/:id/deliveries — `{ items: Delivery[], nextCursor }` (descending). */
export const DeliveryListSchema = ListEnvelopeSchema(DeliverySchema)
export type DeliveryList = ListEnvelope<Delivery>

/**
 * Body of the unauthenticated inbound `POST /hooks/:id` (S-11 R17): `202` for
 * a fresh delivery;〔2026-12-29 补 · 安全审查〕a repeat `x-infinia-event-id`
 * answers `200 {runId, replayed:true}` with the original run and no new run.
 */
export const HookAcceptedSchema = z.strictObject({
  runId: z.string(),
  replayed: z.boolean().optional(),
})
export type HookAccepted = z.infer<typeof HookAcceptedSchema>

/** POST /workflows/validate body — the graph under the editor's validation. */
export const ValidateWorkflowBodySchema = z.strictObject({
  graph: WorkflowGraphSchema,
})
export type ValidateWorkflowBody = z.infer<typeof ValidateWorkflowBodySchema>

/**
 * `200` body of `POST /workflows/validate` (specs/http 路由表补记): the same
 * validation the save routes answer 422 with, reported instead as data. Each
 * error carries a compile diagnostic code; `nodeId` names the offending node
 * when the diagnostic has one.
 */
export const WorkflowValidationSchema = z.strictObject({
  valid: z.boolean(),
  errors: z.array(
    z.strictObject({
      code: z.string(),
      message: z.string(),
      nodeId: z.string().optional(),
    }),
  ),
})
export type WorkflowValidation = z.infer<typeof WorkflowValidationSchema>
