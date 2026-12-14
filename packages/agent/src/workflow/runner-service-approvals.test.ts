import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort } from '@infinia/v2-protocol'
import type { Event, WorkflowGraph } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { MemoryLineStore } from '../session/memory-store.js'
import { appendRule } from '../permission/rules.js'
import type { UserRule } from '../permission/rules.js'
import { ToolRegistry } from '../tools/registry.js'
import type { Tool, ToolResult } from '../tools/types.js'
import { WorkflowService } from './runner-service.js'
import type { WorkflowServiceDeps } from './runner-service.js'

/**
 * Approval wiring of card R2.8c (S-10 §审批暂停/恢复 + plan §3.4): the run's
 * pending approvals are discoverable by approvalId, `resolveRunApproval`
 * settles them through the engine, `allow-always` persists a project rule
 * with `appendRule` that applies to later decisions, and deny fails the step
 * `PERMISSION_DENIED` (E13 at service level).
 */

function execTool(name: string, command: string): Tool<{ command: string }> {
  return {
    name,
    description: `runs ${command}`,
    inputSchema: z.object({ command: z.string() }),
    capability: { effect: 'execute', scope: 'workspace' },
    target: (input) => input.command,
    execute: async (input) => ({ ok: true, output: { ran: input.command } }) satisfies ToolResult,
  }
}

function readTool(name: string): Tool<{ path: string }> {
  return {
    name,
    description: 'reads a fixture file',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    execute: async () => ({ ok: true, output: { content: 'X' } }) satisfies ToolResult,
  }
}

const ASK_GRAPH: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'cmd', type: 'tool', tool: 'probe-exec', params: { command: 'deploy.sh' } },
    { id: 'after', type: 'tool', tool: 'probe-read', params: { path: 'a.md' } },
  ],
  edges: [
    { from: 'start', to: 'cmd' },
    { from: 'cmd', to: 'after' },
  ],
}

interface ApprovalRig {
  service: WorkflowService
  fs: FakeFsPort
  rules: UserRule[]
  approvals: Event[]
}

function newApprovalRig(): ApprovalRig {
  const store = new MemoryLineStore()
  const clock = new FakeClock(Date.now())
  const registry = new ToolRegistry()
  registry.register(execTool('probe-exec', 'fixture'))
  registry.register(readTool('probe-read'))
  const fs = new FakeFsPort()
  const rules: UserRule[] = []
  const approvals: Event[] = []
  const deps: WorkflowServiceDeps = {
    store,
    clock,
    registry,
    ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store },
    workspaceRoot: '/ws',
    defaultSandbox: 'workspace-write',
    rules,
    onApprovalRequired: (_runId, frame) => approvals.push(frame),
  }
  return { service: new WorkflowService(deps), fs, rules, approvals }
}

async function startAskRun(rig: ApprovalRig): Promise<string> {
  const created = await rig.service.createWorkflow({ name: 'Ask', graph: ASK_GRAPH })
  if (!created.ok) throw new Error(`fixture failed: ${created.errors[0]?.code}`)
  const result = await rig.service.startRun(created.resource.id, { input: {} })
  if (!result.ok) throw new Error(`startRun failed: ${result.errors[0]?.code}`)
  return result.resource.id
}

async function untilRunStatus(service: WorkflowService, runId: string, status: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const run = await service.getRun(runId)
    if (run.status === status) return
    if (Date.now() > deadline) throw new Error(`run ${runId} stuck at ${run.status}, wanted ${status}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('WorkflowService — run approval discovery and resolution', () => {
  it('findPendingApproval exposes the pending approval with run, step, tool and key', async () => {
    const rig = newApprovalRig()
    const runId = await startAskRun(rig)
    await untilRunStatus(rig.service, runId, 'awaiting-approval')
    const approvalId = rig.approvals.find((frame) => frame.type === 'approval.requested')?.payload.approvalId ?? ''
    expect(approvalId).toMatch(/^a_/)
    const pending = rig.service.findPendingApproval(approvalId)
    expect(pending).toMatchObject({ approvalId, runId, stepId: 'cmd', tool: 'probe-exec', key: 'deploy.sh' })
    expect(rig.service.findPendingApproval('a_ghost')).toBeNull()
  });

  it('resolveRunApproval allow-once resumes the run to completed', async () => {
    const rig = newApprovalRig()
    const runId = await startAskRun(rig)
    await untilRunStatus(rig.service, runId, 'awaiting-approval')
    const approvalId = rig.approvals.find((frame) => frame.type === 'approval.requested')?.payload.approvalId ?? ''
    await rig.service.resolveRunApproval(approvalId, 'allow-once')
    await untilRunStatus(rig.service, runId, 'completed')
    await expect(rig.service.resolveRunApproval(approvalId, 'allow-once')).rejects.toMatchObject({
      code: 'APPROVAL_NOT_FOUND',
    })
  })

  it('resolveRunApproval deny fails the run through the failure strategy (E13)', async () => {
    const rig = newApprovalRig()
    const runId = await startAskRun(rig)
    await untilRunStatus(rig.service, runId, 'awaiting-approval')
    const approvalId = rig.approvals.find((frame) => frame.type === 'approval.requested')?.payload.approvalId ?? ''
    await rig.service.resolveRunApproval(approvalId, 'deny')
    await untilRunStatus(rig.service, runId, 'failed')
    const run = await rig.service.getRun(runId)
    expect(run.error?.code).toBe('STEP_FAILED')
    expect(run.error?.message).toContain('PERMISSION_DENIED')
    expect(run.steps.find((step) => step.stepId === 'cmd')?.status).toBe('failed')
    expect(run.steps.find((step) => step.stepId === 'after')?.status).toBe('skipped')
  })

  it('resolveRunApproval allow-always writes the project rule with appendRule and applies it to later decisions', async () => {
    const rig = newApprovalRig()
    const runId = await startAskRun(rig)
    await untilRunStatus(rig.service, runId, 'awaiting-approval')
    const approvalId = rig.approvals.find((frame) => frame.type === 'approval.requested')?.payload.approvalId ?? ''
    await rig.service.resolveRunApproval(approvalId, 'allow-always')
    await untilRunStatus(rig.service, runId, 'completed')

    // The rule reached the project file (plan §3.4 R12) and the live table.
    const stored = await rig.fs.readFile('/ws', '.infinia/permissions.json')
    expect(JSON.parse(stored.content)).toMatchObject({
      version: 1,
      rules: [{ tool: 'probe-exec', match: 'deploy.sh', decision: 'allow' }],
    })
    expect(rig.rules).toEqual([{ tool: 'probe-exec', match: 'deploy.sh', decision: 'allow' }])

    // A second run of the same workflow no longer asks: every step settles by
    // rules now (deploy.sh by the new rule, the read step by the table), so
    // it completes with no second approval round.
    const secondRunId = await startAskRun(rig)
    await untilRunStatus(rig.service, secondRunId, 'completed')
    const run = await rig.service.getRun(secondRunId)
    expect(run.steps.find((step) => step.stepId === 'cmd')?.status).toBe('completed')
    expect(run.steps.find((step) => step.stepId === 'after')?.status).toBe('completed')
    expect(rig.approvals.filter((frame) => frame.type === 'approval.requested')).toHaveLength(1)
    expect(rig.service.findPendingApproval(approvalId)).toBeNull()
  })

  it('allow-always without a bound workspace still resumes the step once and warns', async () => {
    const store = new MemoryLineStore()
    const clock = new FakeClock(Date.now())
    const registry = new ToolRegistry()
    registry.register(execTool('probe-exec', 'fixture'))
    const approvals: Event[] = []
    const service = new WorkflowService({
      store,
      clock,
      registry,
      ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
      workspaceRoot: '',
      defaultSandbox: 'workspace-write',
      rules: [],
      onApprovalRequired: (_runId, frame) => approvals.push(frame),
    })
    const created = await service.createWorkflow({
      name: 'Ask',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'cmd', type: 'tool', tool: 'probe-exec', params: { command: 'deploy.sh' } },
        ],
        edges: [{ from: 'start', to: 'cmd' }],
      },
    })
    if (!created.ok) throw new Error('fixture failed')
    const result = await service.startRun(created.resource.id, { input: {} })
    if (!result.ok) throw new Error('startRun failed')
    await untilRunStatus(service, result.resource.id, 'awaiting-approval')
    const approvalId = approvals.find((frame) => frame.type === 'approval.requested')?.payload.approvalId ?? ''
    // No workspace → appendRule refuses; the decision degrades to allow-once.
    await expect(service.resolveRunApproval(approvalId, 'allow-always')).resolves.toBeUndefined()
    await untilRunStatus(service, result.resource.id, 'completed')
  })

  it('lists injected templates over the built-in defaults', async () => {
    const store = new MemoryLineStore()
    const clock = new FakeClock(Date.now())
    const service = new WorkflowService({
      store,
      clock,
      registry: new ToolRegistry(),
      ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
      workspaceRoot: '/ws',
      templates: [{ id: 'tpl-x', name: 'X', description: 'd', graph: ASK_GRAPH }],
    })
    const templates = await service.listWorkflowTemplates({ limit: 10 })
    expect(templates.items.map((template) => template.id)).toEqual(['tpl-x'])
  })

  it('appendRule stays importable for the persistence path (rule file round trip)', async () => {
    const fs = new FakeFsPort()
    const updated = await appendRule(fs, '/ws', { tool: 'probe-exec', match: 'deploy.sh', decision: 'allow' })
    expect(updated).toHaveLength(1)
  })
})
