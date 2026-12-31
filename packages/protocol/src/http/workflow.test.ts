import { describe, expect, it } from 'vitest'

import {
  CreateScheduleBodySchema,
  CreateWebhookBodySchema,
  CreateWorkflowBodySchema,
  DeliveryListSchema,
  DeliverySchema,
  HookAcceptedSchema,
  ResumeRunBodySchema,
  RunSchema,
  ScheduleSchema,
  ScheduleTriggerSchema,
  StartRunBodySchema,
  UpdateScheduleBodySchema,
  UpdateWebhookBodySchema,
  UpdateWorkflowBodySchema,
  ValidateWorkflowBodySchema,
  WebhookListSchema,
  WebhookTriggerSchema,
  WorkflowDocumentSchema,
  WorkflowSchema,
  WorkflowTemplateSchema,
  WorkflowValidationSchema,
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
    // S-11 R17〔2026-12-14 补〕: webhook is the fourth trigger.
    expect(RunSchema.safeParse({ ...base, trigger: 'webhook' }).success).toBe(true)
    expect(RunSchema.safeParse({ ...base, sandbox: 'everything' }).success).toBe(false)
    expect(
      RunSchema.safeParse({ ...base, status: 'running', trigger: 'manual', resumedFrom: 'r_1' }).success,
    ).toBe(true)
  })

  it('accepts steps with the R24 timestamps and rejects non-ISO ones', () => {
    const base = {
      id: 'r_5',
      workflowId: 'w_1',
      status: 'running',
      startedAt: '2026-12-01T08:00:00Z',
    } as const
    expect(
      RunSchema.safeParse({
        ...base,
        steps: [
          { stepId: 'a', status: 'running', startedAt: '2026-12-01T08:00:01Z' },
          { stepId: 'b', status: 'completed', startedAt: '2026-12-01T08:00:02Z', finishedAt: '2026-12-01T08:00:05Z' },
          { stepId: 'c', status: 'pending' },
          { stepId: 'd', status: 'skipped' },
        ],
      }).success,
    ).toBe(true)
    expect(
      RunSchema.safeParse({
        ...base,
        steps: [{ stepId: 'a', status: 'running', startedAt: '08:00:01' }],
      }).success,
    ).toBe(false)
    expect(
      RunSchema.safeParse({
        ...base,
        steps: [{ stepId: 'a', status: 'failed', finishedAt: 'yesterday' }],
      }).success,
    ).toBe(false)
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

  it('CreateWorkflowBody carries the optional description 〔2026-12-15 补 · 卡 W6〕', () => {
    expect(CreateWorkflowBodySchema.safeParse({ name: '新工作流', description: '每周生成周报' }).success).toBe(true)
    expect(CreateWorkflowBodySchema.safeParse({ name: '新工作流', description: '' }).success).toBe(true)
    expect(CreateWorkflowBodySchema.safeParse({ name: '新工作流', description: 3 }).success).toBe(false)
    expect(CreateWorkflowBodySchema.safeParse({ name: '新工作流', blurb: 'x' }).success).toBe(false)
  })

  it('UpdateWorkflowBody carries the optional description and stays a strict replace', () => {
    expect(UpdateWorkflowBodySchema.safeParse({ name: '改名', graph: GRAPH }).success).toBe(true)
    expect(UpdateWorkflowBodySchema.safeParse({ name: '改名', graph: GRAPH, description: '说明' }).success).toBe(true)
    expect(UpdateWorkflowBodySchema.safeParse({ name: '改名', graph: GRAPH, description: '' }).success).toBe(true)
    expect(UpdateWorkflowBodySchema.safeParse({ name: '改名', graph: GRAPH, description: 3 }).success).toBe(false)
    expect(UpdateWorkflowBodySchema.safeParse({ name: '改名', description: '说明' }).success).toBe(false)
    expect(UpdateWorkflowBodySchema.safeParse({ name: '改名', graph: GRAPH, extra: 1 }).success).toBe(false)
  })

  it('StartRunBody accepts the E21 `{}` and an input object', () => {
    expect(StartRunBodySchema.safeParse({}).success).toBe(true)
    expect(StartRunBodySchema.safeParse({ input: { topic: '周报' } }).success).toBe(true)
  })

  it('StartRunBody accepts the optional sandbox (S-10 R19 三值)', () => {
    expect(StartRunBodySchema.safeParse({ input: {}, sandbox: 'read-only' }).success).toBe(true)
    expect(StartRunBodySchema.safeParse({ sandbox: 'unrestricted' }).success).toBe(false)
  })

  it('UpdateScheduleBody is a partial update with at least one key (S-11 R19)', () => {
    expect(UpdateScheduleBodySchema.safeParse({ enabled: true }).success).toBe(true)
    expect(UpdateScheduleBodySchema.safeParse({ name: '改名' }).success).toBe(true)
    expect(
      UpdateScheduleBodySchema.safeParse({
        trigger: { kind: 'daily', time: '09:30' },
        input: { topic: '周报' },
        sandbox: 'read-only',
      }).success,
    ).toBe(true)
    expect(UpdateScheduleBodySchema.safeParse({ enabled: true, name: 'x' }).success).toBe(true)
    // Empty update and unknown keys are INVALID_BODY.
    expect(UpdateScheduleBodySchema.safeParse({}).success).toBe(false)
    expect(UpdateScheduleBodySchema.safeParse({ enabled: 'yes' }).success).toBe(false)
    expect(UpdateScheduleBodySchema.safeParse({ topic: 'x' }).success).toBe(false)
    expect(UpdateScheduleBodySchema.safeParse({ trigger: { kind: 'monthly' } }).success).toBe(false)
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

describe('WebhookTriggerSchema (S-11 R17)', () => {
  const WEBHOOK = {
    id: 'wh_1',
    name: '告警入站',
    workflowId: 'w_1',
    input: { source: 'ops' },
    sandbox: 'read-only',
    enabled: true,
    publicUrl: 'https://example.example/api/v1/hooks/wh_1',
    createdAt: '2026-12-14T08:00:00Z',
  } as const

  it('accepts the resource with optional input/sandbox and rejects missing required fields', () => {
    expect(WebhookTriggerSchema.safeParse(WEBHOOK).success).toBe(true)
    expect(WebhookTriggerSchema.safeParse({ ...WEBHOOK, input: undefined, sandbox: undefined }).success).toBe(true)
    const { enabled: _enabled, ...withoutEnabled } = WEBHOOK
    expect(WebhookTriggerSchema.safeParse(withoutEnabled).success).toBe(false)
    const { publicUrl: _publicUrl, ...withoutPublicUrl } = WEBHOOK
    expect(WebhookTriggerSchema.safeParse(withoutPublicUrl).success).toBe(false)
    expect(WebhookTriggerSchema.safeParse({ ...WEBHOOK, createdAt: 'last week' }).success).toBe(false)
    expect(WebhookTriggerSchema.safeParse({ ...WEBHOOK, id: 'hook_1' }).success).toBe(false)
    expect(WebhookTriggerSchema.safeParse({ ...WEBHOOK, extra: true }).success).toBe(false)
  })

  it('carries the plaintext secret only in create/rotate answers', () => {
    expect(WebhookTriggerSchema.safeParse({ ...WEBHOOK, secret: 'hex-secret' }).success).toBe(true)
    expect(WebhookTriggerSchema.safeParse({ ...WEBHOOK, enabled: false, secret: 7 }).success).toBe(false)
  })
})

describe('webhook request bodies (S-11 R17)', () => {
  it('CreateWebhookBody takes name/workflowId and leaves enabled optional', () => {
    expect(CreateWebhookBodySchema.safeParse({ name: '告警入站', workflowId: 'w_1' }).success).toBe(true)
    expect(
      CreateWebhookBodySchema.safeParse({ name: 'w', workflowId: 'w_1', input: {}, enabled: false }).success,
    ).toBe(true)
    expect(CreateWebhookBodySchema.safeParse({ name: 'w' }).success).toBe(false)
    expect(CreateWebhookBodySchema.safeParse({ name: 'w', workflowId: 'w_1', enabled: 'yes' }).success).toBe(false)
    expect(CreateWebhookBodySchema.safeParse({ name: 'w', workflowId: 'w_1', secret: 'x' }).success).toBe(false)
  })

  it('UpdateWebhookBody is the whole replace with enabled required', () => {
    expect(
      UpdateWebhookBodySchema.safeParse({ name: 'w', workflowId: 'w_1', input: {}, enabled: true }).success,
    ).toBe(true)
    expect(UpdateWebhookBodySchema.safeParse({ name: 'w', workflowId: 'w_1' }).success).toBe(false)
    expect(UpdateWebhookBodySchema.safeParse({ name: 'w', workflowId: 'w_1', enabled: true, extra: 1 }).success)
      .toBe(false)
  })
})

describe('DeliverySchema and HookAcceptedSchema (S-11 R18)', () => {
  it('accepts accepted/rejected deliveries with optional reason and runId', () => {
    expect(
      DeliverySchema.safeParse({ id: 'd_1', at: '2026-12-14T08:00:00Z', status: 'accepted', runId: 'r_1' }).success,
    ).toBe(true)
    expect(
      DeliverySchema.safeParse({ id: 'd_2', at: '2026-12-14T08:00:00Z', status: 'rejected', reason: 'INVALID_BODY' })
        .success,
    ).toBe(true)
    expect(DeliverySchema.safeParse({ id: 'd_3', at: '2026-12-14T08:00:00Z', status: 'failed' }).success).toBe(false)
    expect(DeliverySchema.safeParse({ id: 'd_4', at: '08:00', status: 'accepted' }).success).toBe(false)
    expect(DeliverySchema.safeParse({ id: 'd_5', status: 'accepted' }).success).toBe(false)
  })

  it('DeliveryList wraps items with the nullable cursor', () => {
    const item = { id: 'd_1', at: '2026-12-14T08:00:00Z', status: 'accepted', runId: 'r_1' }
    expect(DeliveryListSchema.safeParse({ items: [item], nextCursor: null }).success).toBe(true)
    expect(DeliveryListSchema.safeParse({ items: [], nextCursor: 'd_9' }).success).toBe(true)
    expect(DeliveryListSchema.safeParse({ items: [item] }).success).toBe(false)
  })

  it('HookAccepted is `{runId}` plus the optional replay flag (S-11 R17〔2026-12-29 补〕)', () => {
    expect(HookAcceptedSchema.safeParse({ runId: 'r_1' }).success).toBe(true)
    expect(HookAcceptedSchema.safeParse({ runId: 'r_1', replayed: true }).success).toBe(true)
    expect(HookAcceptedSchema.safeParse({}).success).toBe(false)
    expect(HookAcceptedSchema.safeParse({ runId: 'r_1', status: 'ok' }).success).toBe(false)
  })
})

describe('workflow validation contracts (specs/http 路由表补记)', () => {
  it('ValidateWorkflowBody carries the graph and nothing else', () => {
    expect(ValidateWorkflowBodySchema.safeParse({ graph: GRAPH }).success).toBe(true)
    expect(ValidateWorkflowBodySchema.safeParse({}).success).toBe(false)
    expect(ValidateWorkflowBodySchema.safeParse({ graph: 'text' }).success).toBe(false)
    expect(ValidateWorkflowBodySchema.safeParse({ graph: GRAPH, extra: 1 }).success).toBe(false)
  })

  it('WorkflowValidation reports valid with empty errors or per-node diagnostics', () => {
    expect(WorkflowValidationSchema.safeParse({ valid: true, errors: [] }).success).toBe(true)
    expect(
      WorkflowValidationSchema.safeParse({
        valid: false,
        errors: [
          { code: 'CYCLE', message: 'graph has a cycle' },
          { code: 'UNKNOWN_TOOL', message: 'no tool named "x"', nodeId: 'read' },
        ],
      }).success,
    ).toBe(true)
    expect(WorkflowValidationSchema.safeParse({ valid: false, errors: [{ code: 'CYCLE' }] }).success).toBe(false)
    expect(
      WorkflowValidationSchema.safeParse({ valid: 'yes', errors: [] }).success,
    ).toBe(false)
  })
})
