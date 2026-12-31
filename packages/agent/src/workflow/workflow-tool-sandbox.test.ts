import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakePermissionBroker, FakeStorePort } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { MemoryLineStore } from '../session/memory-store.js'
import type { Sandbox } from '../permission/index.js'
import { PermissionBrokerService } from '../permission/index.js'
import { createWriteFileTool } from '../tools/files/write-file/index.js'
import { runToolCall } from '../tools/runner.js'
import type { ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from '../tools/runner.js'
import { ToolRegistry } from '../tools/registry.js'
import { WorkflowService } from './runner-service.js'
import { createWorkflowTool } from './workflow-tool.js'

/**
 * specs/workflow R29 / E26〔2026-12-29 补 · 安全审查〕: a `workflow` tool run
 * (trigger `"tool"`) is bound to the calling session's sandbox level, so the
 * run never exceeds the session's authority — in a `read-only` session the
 * saved write-step workflow fails exactly like the direct `write-file` call,
 * even though the service's `chat.defaultSandbox` is `workspace-write`.
 * Real seams throughout: `runToolCall`, the real `write-file` tool, the real
 * `createWorkflowTool`, one shared registry and `FakeFsPort` for session and
 * run.
 */

const ROOT = '/ws'

/** A wall-clock Clock over the real timers (the tool's wait loop needs them). */
const realClock = {
  now: (): number => Date.now(),
  setTimeout(handler: () => void, ms: number): { cancel: () => void } {
    const timer = setTimeout(handler, ms)
    return { cancel: () => clearTimeout(timer) }
  },
  clearTimeout(timer: { cancel: () => void }): void {
    timer.cancel()
  },
}

interface Rig {
  service: WorkflowService
  fs: FakeFsPort
  /** Runs one model tool call through the real runner at the rig's sandbox. */
  run: (tool: string, argumentsText: string) => Promise<ToolRunOutcome>
  /** Saves the E26 write-step workflow and returns its id. */
  createWriteWorkflow: () => Promise<string>
}

function newRig(sessionSandbox: Sandbox, name: string): Rig {
  const store = new MemoryLineStore()
  const fs = new FakeFsPort()
  const fakeClock = new FakeClock()
  // One registry for both sides, as the composition root wires it: the
  // service's engine executes steps from it, the runner resolves calls in it.
  const registry = new ToolRegistry()
  registry.register(createWriteFileTool())
  const service = new WorkflowService({
    store,
    clock: fakeClock,
    registry,
    ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store },
    workspaceRoot: ROOT,
    // The shipped settings default: the fallback the fix must override for
    // tool triggers (R29) — a `read-only` session must not inherit it.
    defaultSandbox: 'workspace-write',
  })
  // Registration order mirrors the composition root: the tool after the
  // service it resolves lazily.
  registry.register(createWorkflowTool({ workflows: service, clock: realClock, pollMs: 5 }))
  let seq = 1
  let call = 1
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: new FakePermissionBroker(fakeClock), clock: fakeClock }),
    clock: fakeClock,
    nextSeq: () => seq++,
    sandbox: sessionSandbox,
    policy: 'on-request',
    rules: [],
    ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store },
  }
  const base: ToolRunBase = {
    sessionId: 's_1',
    turnId: 't_1',
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
  }
  return {
    service,
    fs,
    run: (tool, argumentsText) =>
      runToolCall({ callId: `c_${call++}`, tool, argumentsText }, base, deps),
    createWriteWorkflow: async () => {
      const created = await service.createWorkflow({
        name,
        graph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              inputs: [
                { id: 'path', type: 'string', label: 'p', required: true },
                { id: 'content', type: 'string', label: 'c', required: true },
              ],
            },
            {
              id: 'save',
              type: 'tool',
              tool: 'write-file',
              params: { path: '{{input.path}}', content: '{{input.content}}' },
            },
          ],
          edges: [{ from: 'start', to: 'save' }],
        },
      })
      if (!created.ok) throw new Error(`fixture workflow failed: ${created.errors[0]?.code}`)
      return created.resource.id
    },
  }
}

interface ToolOutput {
  runId: string
  status: string
  error?: { code: string; message: string }
}

describe('workflow tool run sandbox binding (specs/workflow R29 / E26)', () => {
  it('a read-only session denies the direct write and the workflow-started run alike', async () => {
    const rig = newRig('read-only', 'Read-only flow')
    const workflowId = await rig.createWriteWorkflow()

    // The identical direct call: denied before execution, no file.
    const direct = await rig.run('write-file', '{"path":"out.md","content":"hi"}')
    expect(direct.result).toEqual({ ok: false, error: { code: 'PERMISSION_DENIED', message: expect.any(String) } })
    expect(await rig.fs.stat(ROOT, 'out.md')).toBeNull()

    // The run through the tool must not inherit the workspace-write default.
    const started = await rig.run('workflow', JSON.stringify({ workflowId, input: { path: 'out.md', content: 'hi' } }))
    expect(started.result.ok).toBe(true)
    if (!started.result.ok) return
    const output = started.result.output as ToolOutput
    expect(output.status).toBe('failed')
    expect(output.error?.code).toBe('STEP_FAILED')

    const run = await rig.service.getRun(output.runId)
    expect(run.trigger).toBe('tool')
    expect(run.sandbox).toBe('read-only')
    expect(run.status).toBe('failed')
    expect(run.error?.code).toBe('STEP_FAILED')
    expect(run.error?.message).toContain('PERMISSION_DENIED')
    expect(run.steps.map(({ stepId, status }) => ({ stepId, status }))).toEqual([
      { stepId: 'save', status: 'failed' },
    ])
    expect(await rig.fs.stat(ROOT, 'out.md')).toBeNull()
  })

  it('a workspace-write session completes the same run and writes the file', async () => {
    const rig = newRig('workspace-write', 'Workspace-write flow')
    const workflowId = await rig.createWriteWorkflow()

    const started = await rig.run('workflow', JSON.stringify({ workflowId, input: { path: 'out.md', content: 'hi' } }))
    expect(started.result.ok).toBe(true)
    if (!started.result.ok) return
    const output = started.result.output as ToolOutput
    expect(output.status).toBe('completed')

    const run = await rig.service.getRun(output.runId)
    expect(run.trigger).toBe('tool')
    expect(run.sandbox).toBe('workspace-write')
    expect(run.steps.map(({ stepId, status }) => ({ stepId, status }))).toEqual([
      { stepId: 'save', status: 'completed' },
    ])
    const file = await rig.fs.readFile(ROOT, 'out.md')
    expect(file.binary).toBe(false)
    expect(file.content).toBe('hi')
  })
})
