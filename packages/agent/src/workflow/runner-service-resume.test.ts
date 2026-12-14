import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort } from '@infinia/v2-protocol'
import type { WorkflowGraph } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { MemoryLineStore } from '../session/memory-store.js'
import { ToolRegistry } from '../tools/registry.js'
import type { Tool } from '../tools/types.js'
import { WorkflowService } from './runner-service.js'

// S-11 R13/R14 resume semantics behind WorkflowService.resumeRun (card R2.8b,
// reviewer ruling: 失败续跑 in the first tier): a failed (or cancelled) run
// forks — completed outputs up to the cut step are reused, the failure point
// and everything after re-executes — while completed/running sources answer
// RESUME_CONFLICT.

const FLAKY_SAVE: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'read', type: 'tool', tool: 'resume-read', params: { path: 'a.md' } },
    {
      id: 'save',
      type: 'tool',
      tool: 'resume-save',
      params: { path: 'out.md', content: '{{nodes.read.output.content}}' },
    },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'save' },
  ],
}

const SIMPLE: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [{ id: 'path', type: 'string', label: 'p', required: true }] },
    { id: 'read', type: 'tool', tool: 'resume-read', params: { path: '{{input.path}}' } },
    {
      id: 'save',
      type: 'tool',
      tool: 'resume-save',
      params: { path: 'copy.md', content: '{{nodes.read.output.content}}' },
    },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'save' },
  ],
}

async function resumeRig(): Promise<{
  service: WorkflowService
  readCalls: { count: number }
  saveCalls: { count: number }
}> {
  const store = new MemoryLineStore()
  const readCalls = { count: 0 }
  const saveCalls = { count: 0 }
  const registry = new ToolRegistry()
  const read: Tool<{ path: string }> = {
    name: 'resume-read',
    description: 'returns a fixed payload',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    execute: async () => {
      readCalls.count += 1
      return { ok: true, output: { content: 'X CONTENT' } }
    },
  }
  const save: Tool<{ path: string; content: string }> = {
    name: 'resume-save',
    description: 'fails on the first call and succeeds afterwards',
    inputSchema: z.object({ path: z.string(), content: z.string() }),
    capability: { effect: 'write', scope: 'workspace' },
    execute: async () => {
      saveCalls.count += 1
      if (saveCalls.count === 1) {
        return { ok: false, error: { code: 'COMMAND_FAILED', message: 'disk full' } }
      }
      return { ok: true, output: { written: 'out.md' } }
    },
  }
  registry.register(read)
  registry.register(save)
  let seq = 0
  const service = new WorkflowService({
    store,
    clock: new FakeClock(Date.now()),
    registry,
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
    workspaceRoot: '/ws',
    defaultSandbox: 'full-access',
    generateWorkflowId: () => `w_${++seq}`,
    generateRunId: () => `r_${++seq + 400}`,
  })
  return { service, readCalls, saveCalls }
}

async function untilTerminal(service: WorkflowService, runId: string): Promise<Awaited<ReturnType<WorkflowService['getRun']>>> {
  const deadline = Date.now() + 3000
  for (;;) {
    const run = await service.getRun(runId)
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') return run
    if (Date.now() > deadline) throw new Error(`run ${runId} did not settle, still ${run.status}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('WorkflowService.resumeRun — fork from the failed step (S-11 E9)', () => {
  it('reuses completed step outputs and re-executes from the failed step', async () => {
    const { service, readCalls, saveCalls } = await resumeRig()
    const created = await service.createWorkflow({ name: 'W', graph: FLAKY_SAVE })
    const id = created.ok ? created.resource.id : ''
    const first = await service.startRun(id, { input: {} })
    if (!first.ok) throw new Error('startRun failed')
    const source = await untilTerminal(service, first.resource.id)
    expect(source.status).toBe('failed')
    expect(readCalls.count).toBe(1)
    expect(saveCalls.count).toBe(1)

    const resumed = await service.resumeRun(first.resource.id, {})
    expect(resumed.resumedFrom).toBe(first.resource.id)
    expect(resumed.trigger).toBe('manual')
    expect(resumed.id).not.toBe(first.resource.id)
    const finished = await untilTerminal(service, resumed.id)
    expect(finished.status).toBe('completed')
    // The read step was not re-executed (output reused); the flaky save succeeded on its second run.
    expect(readCalls.count).toBe(1)
    expect(saveCalls.count).toBe(2)
    const run = await service.getRun(resumed.id)
    expect(run.steps.find((s) => s.stepId === 'read')).toMatchObject({
      status: 'completed',
      output: { content: 'X CONTENT' },
    })
    expect(run.steps.find((s) => s.stepId === 'save')).toMatchObject({ status: 'completed' })
  })

  it('honors an explicit fromStepId and rejects unknown ones (R14)', async () => {
    const { service, readCalls } = await resumeRig()
    const created = await service.createWorkflow({ name: 'W', graph: FLAKY_SAVE })
    const id = created.ok ? created.resource.id : ''
    const first = await service.startRun(id, { input: {} })
    if (!first.ok) throw new Error('startRun failed')
    await untilTerminal(service, first.resource.id)

    const resumed = await service.resumeRun(first.resource.id, { fromStepId: 'read' })
    const finished = await untilTerminal(service, resumed.id)
    expect(finished.status).toBe('completed')
    expect(readCalls.count).toBe(1)
    await expect(service.resumeRun(first.resource.id, { fromStepId: 'ghost' })).rejects.toMatchObject({
      code: 'RESUME_CONFLICT',
    })
  })
})

describe('WorkflowService.resumeRun — source-state conflicts (S-11 E10)', () => {
  it('only failed or cancelled sources resume (RESUME_CONFLICT)', async () => {
    const { service } = await resumeRig()
    const created = await service.createWorkflow({ name: 'W', graph: SIMPLE })
    const id = created.ok ? created.resource.id : ''

    // Completed source: the save tool fails on its first call, so the first
    // run fails and the second one (same workflow) completes.
    const first = await service.startRun(id, { input: { path: 'a.md' } })
    if (!first.ok) throw new Error('startRun failed')
    await untilTerminal(service, first.resource.id)
    const second = await service.startRun(id, { input: { path: 'a.md' } })
    if (!second.ok) throw new Error('startRun failed')
    const completed = await untilTerminal(service, second.resource.id)
    expect(completed.status).toBe('completed')
    await expect(service.resumeRun(second.resource.id, {})).rejects.toMatchObject({ code: 'RESUME_CONFLICT' })

    // Unknown source.
    await expect(service.resumeRun('r_missing', {})).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
  })
})
