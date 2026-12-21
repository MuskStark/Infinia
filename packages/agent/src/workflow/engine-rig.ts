import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort } from '@infinia/v2-protocol'
import type { Event, JsonValue, SandboxLevel } from '@infinia/v2-protocol'
import { z } from 'zod'

import { MemoryLineStore } from '../session/memory-store.js'
import { ToolRegistry } from '../tools/registry.js'
import type { Tool, ToolContext, ToolResult } from '../tools/types.js'
import { compileWorkflow } from './compile.js'
import { WorkflowEngine } from './engine.js'
import type { WorkflowEngineDeps } from './engine.js'
import type { ResolveModel } from './engine-llm.js'
import { WorkflowRunStore } from './run-store.js'
import type { WorkflowRunRecord } from './run-store.js'

/**
 * Shared rig for the engine tests (card R2.8b): fake in-memory tools, a fake
 * clock and an in-memory store; frames are captured in order for assertions.
 */

export interface Sink {
  writes: Array<Record<string, unknown>>
  calls: string[]
  concurrent: number
  maxConcurrent: number
  gate: Promise<void>
}

export interface Rig {
  store: MemoryLineStore
  clock: FakeClock
  runStore: WorkflowRunStore
  engine: WorkflowEngine
  sink: Sink
  frames: Event[]
  /** The run ports' file system (C34 read-state tests seed workspace files). */
  fs: FakeFsPort
}

export function newRig(
  options: {
    sandbox?: SandboxLevel
    concurrency?: number
    gate?: Promise<void>
    /** Registered after the fake tools (C34: the real file tools). */
    extraTools?: readonly Tool<unknown>[]
    /** R23 approval-timeout budget (S-10 R23); absent = the 120 000 default. */
    approvalTimeoutMs?: number
    /** R26: model resolution for `llm` steps (engine-llm tests wire a fake port). */
    resolveModel?: ResolveModel
  } = {},
): Rig {
  const store = new MemoryLineStore()
  const clock = new FakeClock()
  const sink: Sink = {
    writes: [],
    calls: [],
    concurrent: 0,
    maxConcurrent: 0,
    gate: options.gate ?? Promise.resolve(),
  }
  const runStore = new WorkflowRunStore({ store, clock })
  const frames: Event[] = []
  const registry = new ToolRegistry()
  const enter =
    (effect: string): ((body: () => Promise<ToolResult>) => Promise<ToolResult>) =>
    async (body) => {
      sink.calls.push(effect)
      sink.concurrent += 1
      sink.maxConcurrent = Math.max(sink.maxConcurrent, sink.concurrent)
      try {
        return await body()
      } finally {
        sink.concurrent -= 1
      }
    }

  const readSource: Tool<{ path: string }> = {
    name: 'read-source',
    description: 'returns a fixed payload',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    execute: (input) =>
      enter('read')(async () => {
        // E5: content "7" drives the numeric condition branch.
        return { ok: true, output: { content: input.path === 'n.txt' ? '7' : 'A CONTENT' } }
      }),
  }

  const writeSink: Tool<{ path: string; content: string }> = {
    name: 'write-sink',
    description: 'records writes',
    inputSchema: z.object({ path: z.string(), content: z.string() }),
    capability: { effect: 'write', scope: 'workspace' },
    execute: (input) =>
      enter('write')(async () => {
        sink.writes.push({ ...input })
        return { ok: true, output: { written: input.path } }
      }),
  }

  const alwaysFail: Tool<{ command: string }> = {
    name: 'always-fail',
    description: 'fails with a structured error',
    inputSchema: z.object({ command: z.string() }),
    capability: { effect: 'execute', scope: 'workspace' },
    execute: () =>
      enter('execute')(async () => {
        return { ok: false, error: { code: 'COMMAND_FAILED', message: 'exit code 3' } }
      }),
  }

  const execOk: Tool<{ command: string }> = {
    name: 'exec-ok',
    description: 'completes promptly with a successful output',
    inputSchema: z.object({ command: z.string() }),
    capability: { effect: 'execute', scope: 'workspace' },
    target: (input) => input.command,
    execute: (input) =>
      enter('execute')(async () => {
        return { ok: true, output: { ran: input.command } }
      }),
  }

  const needsString: Tool<{ text: string }> = {
    name: 'needs-string',
    description: 'requires a string parameter',
    inputSchema: z.object({ text: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    execute: (input) => enter('read')(async () => ({ ok: true, output: { echo: input.text } })),
  }

  const hangUntilSignal: Tool<{ command: string }> = {
    name: 'hang-until-signal',
    description: 'resolves only when the cancellation signal fires',
    inputSchema: z.object({ command: z.string() }),
    capability: { effect: 'execute', scope: 'workspace' },
    execute: (_input, ctx: ToolContext) =>
      enter('execute')(
        () =>
          new Promise<{ ok: true; output: unknown }>((resolve) => {
            ctx.signal.addEventListener(
              'abort',
              () => {
                resolve({ ok: true, output: { aborted: true } })
              },
              { once: true },
            )
          }),
      ),
  }

  const gateTool: Tool<{ command: string }> = {
    name: 'gated',
    description: 'blocks until the rig gate opens',
    inputSchema: z.object({ command: z.string() }),
    capability: { effect: 'execute', scope: 'workspace' },
    execute: (_input, ctx: ToolContext) =>
      enter('execute')(
        () =>
          new Promise<{ ok: true; output: unknown }>((resolve) => {
            const onAbort = (): void => resolve({ ok: true, output: null })
            if (ctx.signal.aborted) {
              onAbort()
              return
            }
            ctx.signal.addEventListener('abort', onAbort, { once: true })
            void sink.gate.then(() => {
              ctx.signal.removeEventListener('abort', onAbort)
              resolve({ ok: true, output: null })
            })
          }),
      ),
  }

  registry.register(readSource)
  registry.register(writeSink)
  registry.register(alwaysFail)
  registry.register(execOk)
  registry.register(needsString)
  registry.register(hangUntilSignal)
  registry.register(gateTool)
  for (const tool of options.extraTools ?? []) registry.register(tool)

  const fs = new FakeFsPort()

  const deps: WorkflowEngineDeps = {
    store: runStore,
    registry,
    clock,
    ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store },
    workspaceRoot: '/ws',
    ...(options.concurrency !== undefined ? { concurrency: options.concurrency } : {}),
    ...(options.approvalTimeoutMs !== undefined ? { approvalTimeoutMs: options.approvalTimeoutMs } : {}),
    ...(options.resolveModel !== undefined ? { resolveModel: options.resolveModel } : {}),
    onFrame: (frame) => {
      frames.push(frame)
    },
  }
  return { store, clock, runStore, engine: new WorkflowEngine(deps), sink, frames, fs }
}

let recordSeq = 0

/** Compiles a graph (throwing on diagnostics — engine tests use valid graphs) and persists a run record. */
export async function makeRecord(
  runStore: WorkflowRunStore,
  graph: unknown,
  overrides: Partial<{ input: JsonValue; sandbox: SandboxLevel; outputs: Record<string, JsonValue> }> = {},
): Promise<WorkflowRunRecord> {
  recordSeq += 1
  const compiled = compileWorkflow(graph)
  if (!compiled.ok) throw new Error(`fixture graph failed to compile: ${compiled.errors[0]?.code}`)
  const record: WorkflowRunRecord = {
    id: `r_${String(recordSeq).padStart(3, '0')}`,
    workflowId: 'w_test',
    input: overrides.input ?? {},
    // `full-access` lets execute/workspace tools run without the approval
    // pause; the approval tests pass `read-only` explicitly (E12/E13).
    sandbox: overrides.sandbox ?? 'full-access',
    trigger: 'manual',
    plan: compiled.plan,
    startedAt: new Date(0).toISOString(),
    outputs: overrides.outputs ?? {},
  }
  await runStore.create(record)
  return record
}

export const TWO_STEP = {
  nodes: [
    { id: 'start', type: 'start', inputs: [{ id: 'path', type: 'string', label: 'p', required: true }] },
    { id: 'read', type: 'tool', tool: 'read-source', params: { path: '{{input.path}}' } },
    {
      id: 'save',
      type: 'tool',
      tool: 'write-sink',
      params: { path: 'copy.md', content: '{{nodes.read.output.content}}' },
    },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'save' },
  ],
}

export const CONDITIONAL = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'read', type: 'tool', tool: 'read-source', params: { path: 'n.txt' } },
    { id: 'cond', type: 'condition', expr: { left: '{{nodes.read.output.content}}', op: 'gt', right: '5' } },
    { id: 'big', type: 'tool', tool: 'write-sink', params: { path: 'big.txt', content: 'b' } },
    { id: 'small', type: 'tool', tool: 'write-sink', params: { path: 'small.txt', content: 's' } },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'cond' },
    { from: 'cond', fromPort: 'then', to: 'big' },
    { from: 'cond', fromPort: 'else', to: 'small' },
  ],
}

type RunUpdatedFrame = Extract<Event, { type: 'run.updated' }>
type StepUpdatedFrame = Extract<Event, { type: 'run.step.updated' }>

export function stepFrame(frames: readonly Event[], stepId: string, status: string): StepUpdatedFrame | undefined {
  return frames.find(
    (frame): frame is StepUpdatedFrame =>
      frame.type === 'run.step.updated' && frame.payload.stepId === stepId && frame.payload.status === status,
  )
}

export function findRunFrame(frames: readonly Event[], status: string): RunUpdatedFrame | undefined {
  return frames.find(
    (frame): frame is RunUpdatedFrame => frame.type === 'run.updated' && frame.payload.status === status,
  )
}

export function frameLabel(frame: Event): string {
  if (frame.type === 'run.updated') return `run:${frame.payload.status}`
  if (frame.type === 'run.step.updated') return `step:${frame.payload.stepId}:${frame.payload.status}`
  return frame.type
}
