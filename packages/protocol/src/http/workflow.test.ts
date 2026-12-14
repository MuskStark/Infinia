import { describe, expect, it } from 'vitest'

import {
  CreateScheduleBodySchema,
  CreateWorkflowBodySchema,
  ResumeRunBodySchema,
  RunSchema,
  ScheduleSchema,
  ScheduleTriggerSchema,
  StartRunBodySchema,
  UpdateScheduleBodySchema,
  WorkflowDocumentSchema,
  WorkflowSchema,
  WorkflowTemplateSchema,
} from './index.js'
import { validGraph } from './test-support.js'

// S-15 resource field tables for Workflow / WorkflowTemplate / Run / Schedule,
// including the per-kind trigger requirements and the E21 run-start body.

const GRAPH = validGraph()

const WORKFLOW = {
  id: 'w_1',
  name: '周报生成',
  graph: GRAPH,
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
} as const

describe('WorkflowSchema', () => {
  it('accepts a workflow with a valid graph (S-10 图模型)', () => {
    expect(WorkflowSchema.safeParse(WORKFLOW).success).toBe(true)
  })

  it('rejects a workflow whose graph is not a valid graph (S-10 R1)', () => {
    expect(WorkflowSchema.safeParse({ ...WORKFLOW, graph: 'text graph' }).success).toBe(false)
    expect(
      WorkflowSchema.safeParse({ ...WORKFLOW, graph: { nodes: [{ id: 'n1' }], edges: [] } }).success,
    ).toBe(false)
    // `{nodes: [], edges: []}` is shape-valid; NO_START and friends stay compile-time.
    expect(WorkflowSchema.safeParse({ ...WORKFLOW, graph: { nodes: [], edges: [] } }).success).toBe(true)
    expect(WorkflowSchema.safeParse({ ...WORKFLOW, graph: { nodes: [] } }).success).toBe(false)
  })

  it('accepts the optional description (ui-workflow 列表行说明)', () => {
    expect(WorkflowSchema.safeParse({ ...WORKFLOW, description: '每周生成周报' }).success).toBe(true)
    expect(WorkflowSchema.safeParse({ ...WORKFLOW, description: 3 }).success).toBe(false)
  })

  it('rejects a missing graph and non-w_ ids', () => {
    const { graph: _graph, ...withoutGraph } = WORKFLOW
    expect(WorkflowSchema.safeParse(withoutGraph).success).toBe(false)
    expect(WorkflowSchema.safeParse({ ...WORKFLOW, id: 'flow_1' }).success).toBe(false)
    expect(WorkflowSchema.safeParse({ ...WORKFLOW, graph: undefined }).success).toBe(false)
  })
})

describe('WorkflowTemplateSchema', () => {
  it('accepts a template with description and graph', () => {
    expect(
      WorkflowTemplateSchema.safeParse({
        id: 'tpl_1',
        name: '模板',
        description: '说明',
        graph: GRAPH,
      }).success,
    ).toBe(true)
    expect(WorkflowTemplateSchema.safeParse({ id: 'tpl_1', name: '模板', graph: GRAPH }).success)
      .toBe(false)
  })
})

describe('RunSchema', () => {
  it('accepts a running run with steps and optional input', () => {
    expect(
      RunSchema.safeParse({
        id: 'r_1',
        workflowId: 'w_1',
        status: 'running',
        input: { topic: '周报' },
        steps: [{ stepId: 'draft', status: 'completed', output: { ok: true } }],
        startedAt: '2026-12-01T08:00:00Z',
      }).success,
    ).toBe(true)
  })

  it('accepts a failed run with the finished timestamp and error', () => {
    expect(
      RunSchema.safeParse({
        id: 'r_2',
        workflowId: 'w_1',
        status: 'failed',
        steps: [{ stepId: 'draft', status: 'failed' }],
        error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'boom' },
        startedAt: '2026-12-01T08:00:00Z',
        finishedAt: '2026-12-01T08:05:00Z',
      }).success,
    ).toBe(true)
  })

  it('requires steps and rejects unknown statuses', () => {
    expect(
      RunSchema.safeParse({ id: 'r_3', workflowId: 'w_1', status: 'running', startedAt: '2026-12-01T08:00:00Z' })
        .success,
    ).toBe(false)
    expect(
      RunSchema.safeParse({
        id: 'r_3',
        workflowId: 'w_1',
        status: 'paused',
        steps: [],
        startedAt: '2026-12-01T08:00:00Z',
      }).success,
    ).toBe(false)
  })

  it('accepts the optional sandbox, trigger and resumedFrom (S-10 R19 / S-11 R13/R14)', () => {
    const base = {
      id: 'r_4',
      workflowId: 'w_1',
      status: 'running',
      steps: [],
      startedAt: '2026-12-01T08:00:00Z',
    } as const
    expect(RunSchema.safeParse({ ...base, sandbox: 'workspace-write', trigger: 'schedule' }).success).toBe(true)
    expect(RunSchema.safeParse({ ...base, trigger: 'webhook' }).success).toBe(false)
    expect(RunSchema.safeParse({ ...base, sandbox: 'everything' }).success).toBe(false)
    expect(
      RunSchema.safeParse({ ...base, status: 'running', trigger: 'manual', resumedFrom: 'r_1' }).success,
    ).toBe(true)
  })
})

describe('ScheduleTriggerSchema', () => {
  it('accepts every kind with its required fields', () => {
    expect(ScheduleTriggerSchema.safeParse({ kind: 'interval', intervalSeconds: 300 }).success)
      .toBe(true)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'cron', cronExpr: '0 9 * * 1' }).success)
      .toBe(true)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'daily', time: '09:00' }).success).toBe(true)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'weekly', time: '09:00', weekday: 1 }).success)
      .toBe(true)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'once', at: '2026-12-02T09:00:00Z' }).success)
      .toBe(true)
  })

  it('enforces the per-kind required field (按 kind 校验必带项)', () => {
    expect(ScheduleTriggerSchema.safeParse({ kind: 'interval' }).success).toBe(false)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'cron' }).success).toBe(false)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'daily', time: '9:00' }).success).toBe(false)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'weekly', time: '09:00' }).success).toBe(false)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'weekly', time: '09:00', weekday: 7 }).success)
      .toBe(false)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'once' }).success).toBe(false)
    expect(ScheduleTriggerSchema.safeParse({ kind: 'monthly' }).success).toBe(false)
  })
})

describe('ScheduleSchema', () => {
  it('accepts a weekly schedule with input and enabled flag', () => {
    expect(
      ScheduleSchema.safeParse({
        id: 'sch_1',
        name: '每周例会准备',
        trigger: { kind: 'weekly', time: '09:00', weekday: 1 },
        workflowId: 'w_1',
        input: { topic: '周报' },
        enabled: true,
      }).success,
    ).toBe(true)
    expect(
      ScheduleSchema.safeParse({
        id: 'sch_1',
        name: '每周例会准备',
        trigger: { kind: 'weekly', time: '09:00' },
        workflowId: 'w_1',
        enabled: false,
      }).success,
    ).toBe(false)
  })

  it('accepts the derived nextFireAt and the optional sandbox (S-11 增补字段)', () => {
    const base = {
      id: 'sch_2',
      name: '每日备份',
      trigger: { kind: 'daily', time: '09:00' },
      workflowId: 'w_1',
      enabled: true,
    } as const
    expect(ScheduleSchema.safeParse({ ...base, nextFireAt: '2026-12-04T09:00:00Z' }).success).toBe(true)
    expect(ScheduleSchema.safeParse({ ...base, sandbox: 'read-only' }).success).toBe(true)
    expect(ScheduleSchema.safeParse({ ...base, nextFireAt: 'tomorrow' }).success).toBe(false)
    expect(ScheduleSchema.safeParse({ ...base, sandbox: 'full' }).success).toBe(false)
  })
})

describe('request bodies', () => {
  it('CreateWorkflowBody allows an optional graph and rejects a non-graph one', () => {
    expect(CreateWorkflowBodySchema.safeParse({ name: '新工作流' }).success).toBe(true)
    expect(CreateWorkflowBodySchema.safeParse({ name: '新工作流', graph: GRAPH }).success)
      .toBe(true)
    expect(
      CreateWorkflowBodySchema.safeParse({ name: '新工作流', graph: { nodes: [{ id: 'n1' }], edges: [] } })
        .success,
    ).toBe(false)
  })

  it('StartRunBody accepts the E21 `{}` and an input object', () => {
    expect(StartRunBodySchema.safeParse({}).success).toBe(true)
    expect(StartRunBodySchema.safeParse({ input: { topic: '周报' } }).success).toBe(true)
  })

  it('StartRunBody accepts the optional sandbox (S-10 R19 三值)', () => {
    expect(StartRunBodySchema.safeParse({ input: {}, sandbox: 'read-only' }).success).toBe(true)
    expect(StartRunBodySchema.safeParse({ sandbox: 'unrestricted' }).success).toBe(false)
  })

  it('UpdateScheduleBody is exactly `{enabled}` (S-11 PATCH 增补)', () => {
    expect(UpdateScheduleBodySchema.safeParse({ enabled: true }).success).toBe(true)
    expect(UpdateScheduleBodySchema.safeParse({}).success).toBe(false)
    expect(UpdateScheduleBodySchema.safeParse({ enabled: 'yes' }).success).toBe(false)
    expect(UpdateScheduleBodySchema.safeParse({ enabled: true, name: 'x' }).success).toBe(false)
  })

  it('ResumeRunBody carries an optional fromStepId (S-11 R14)', () => {
    expect(ResumeRunBodySchema.safeParse({}).success).toBe(true)
    expect(ResumeRunBodySchema.safeParse({ fromStepId: 'save' }).success).toBe(true)
    expect(ResumeRunBodySchema.safeParse({ fromStepId: 1 }).success).toBe(false)
    expect(ResumeRunBodySchema.safeParse({ fromStepId: 'save', extra: true }).success).toBe(false)
  })

  it('WorkflowDocument accepts the .ipk envelope with lenient kind/specVersion (R21 gate at the route)', () => {
    const document = {
      kind: 'infinia-workflow',
      specVersion: 1,
      name: '周报生成',
      exportedAt: '2026-12-03T08:00:00Z',
      graph: GRAPH,
    }
    expect(WorkflowDocumentSchema.safeParse(document).success).toBe(true)
    // Wrong values pass the shape so the route can answer 422 (S-10 R18).
    expect(WorkflowDocumentSchema.safeParse({ ...document, kind: 'other', specVersion: 2 }).success).toBe(true)
    // Missing envelope fields pass so the version gate answers 422, not 400.
    expect(WorkflowDocumentSchema.safeParse({ name: 'x', graph: GRAPH }).success).toBe(true)
    // Not an object / wrong types are INVALID_BODY (400).
    expect(WorkflowDocumentSchema.safeParse('name: 周报').success).toBe(false)
    expect(WorkflowDocumentSchema.safeParse({ ...document, specVersion: 'one' }).success).toBe(false)
    expect(WorkflowDocumentSchema.safeParse({ ...document, extra: true }).success).toBe(false)
  })

  it('CreateScheduleBody rejects an unknown workflow id shape (INVALID_WORKFLOW_ID is server-side)', () => {
    expect(
      CreateScheduleBodySchema.safeParse({
        name: 's',
        trigger: { kind: 'daily', time: '09:00' },
        workflowId: 'w_missing',
      }).success,
    ).toBe(true)
    expect(
      CreateScheduleBodySchema.safeParse({
        name: 's',
        trigger: { kind: 'daily', time: '09:00' },
      }).success,
    ).toBe(false)
  })
})
