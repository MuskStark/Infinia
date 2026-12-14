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

/** Where a run came from (S-10 StorePort record / S-11 审计): manual start, scheduler delivery or the `workflow` tool. */
export const RunTriggers = ['manual', 'schedule', 'tool'] as const
export const RunTriggerSchema = z.enum(RunTriggers)
export type RunTrigger = (typeof RunTriggers)[number]

export const RunStepSchema = z.strictObject({
  stepId: z.string(),
  status: RunStepStatusSchema,
  output: JsonValueSchema.optional(),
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
  graph: WorkflowGraphSchema.optional(),
})
export type CreateWorkflowBody = z.infer<typeof CreateWorkflowBodySchema>

/** PUT /workflows/:id body. */
export const UpdateWorkflowBodySchema = z.strictObject({
  name: z.string(),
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
 * `PATCH /schedules/:id` body (S-11 增补路由): enable/disable only —
 * changing trigger/workflowId/input is delete-and-recreate (S-11 不做什么).
 */
export const UpdateScheduleBodySchema = z.strictObject({
  enabled: z.boolean(),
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
