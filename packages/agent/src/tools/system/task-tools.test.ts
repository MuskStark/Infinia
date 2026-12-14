import { describe, expect, it } from 'vitest'

import {
  FakeBackgroundExecPort,
  FakeClock,
  FakeLogger,
  FakeTaskOutputReader,
} from '@infinia/v2-protocol'

import { TaskRegistryImpl } from '../../tasks/registry.js'
import type { TaskRegistry, TaskRegistrySource } from '../../tasks/types.js'
import type { ToolContext } from '../types.js'
import { createRunCommandTool } from './run-command/index.js'
import { createTaskOutputTool } from './task-output/index.js'
import { createTaskStopTool } from './task-stop/index.js'

/** Harness: real TaskRegistry over fakes, exposed through the tool source. */
function makeHarness(options?: { file?: string }) {
  const exec = new FakeBackgroundExecPort()
  const reader = new FakeTaskOutputReader(options?.file ?? '')
  const registry: TaskRegistry = new TaskRegistryImpl({
    sessionId: 's_test',
    exec,
    reader,
    clock: new FakeClock(Date.parse('2026-12-02T08:00:00.000Z')),
  })
  const source: TaskRegistrySource = { registryFor: (sessionId) => (sessionId === 's_test' ? registry : undefined) }
  const base: Omit<ToolContext, 'ports'> = {
    sessionId: 's_test',
    turnId: 't_test',
    callId: 'c_test',
    workspaceRoot: '/workspace',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
  }
  return { exec, reader, registry, source, ctx: (ports?: Partial<ToolContext['ports']>): ToolContext => ({
    ...base,
    ports: {
      fs: {} as ToolContext['ports']['fs'],
      exec: {} as ToolContext['ports']['exec'],
      http: {} as ToolContext['ports']['http'],
      store: {} as ToolContext['ports']['store'],
      ...ports,
    },
  }) }
}

describe('run-command runInBackground (builtin.md, card C33)', () => {
  it('returns immediately with taskId / running / outputPath and spawns once', async () => {
    const { exec, registry, source, ctx } = makeHarness()
    const tool = createRunCommandTool({ tasks: source })
    const result = await tool.execute({ command: 'npm run build', runInBackground: true }, ctx())
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(result.output).toEqual({
      taskId: 'task_1',
      status: 'running',
      outputPath: '/data/tasks/s_test/task_1.log',
    })
    expect(exec.calls).toHaveLength(1)
    expect(registry.get('task_1').status).toBe('running')
    // The returned outputPath is readable immediately: the port saw it and the
    // record carries the same path.
    expect(registry.get('task_1').outputPath).toBe('/data/tasks/s_test/task_1.log')
  })

  it('background commands are always judged execute, even for readonly text', () => {
    const { source } = makeHarness()
    const tool = createRunCommandTool({ tasks: source })
    expect(tool.capabilityOf?.({ command: 'ls -la', runInBackground: true })).toEqual({
      effect: 'execute',
      scope: 'workspace',
    })
    // Foreground keeps the dynamic readonly judgement (regression guard).
    expect(tool.capabilityOf?.({ command: 'ls -la' })).toEqual({ effect: 'read', scope: 'workspace' })
  })

  it('TASK_LIMIT when three tasks are already running; TASK_UNAVAILABLE without wiring', async () => {
    const { registry, source, ctx } = makeHarness()
    const tool = createRunCommandTool({ tasks: source })
    for (let index = 0; index < 3; index += 1) {
      const started = await tool.execute({ command: `job${String(index)}`, runInBackground: true }, ctx())
      if (!started.ok) throw new Error('expected the first three starts to succeed')
    }
    const fourth = await tool.execute({ command: 'job4', runInBackground: true }, ctx())
    expect(fourth.ok).toBe(false)
    if (fourth.ok) throw new Error('expected TASK_LIMIT')
    expect(fourth.error.code).toBe('TASK_LIMIT')
    expect(registry.list().filter((record) => record.status === 'running')).toHaveLength(3)

    const unwired = createRunCommandTool()
    const unavailable = await unwired.execute({ command: 'x', runInBackground: true }, ctx())
    expect(unavailable.ok).toBe(false)
    if (unavailable.ok) throw new Error('expected TASK_UNAVAILABLE')
    expect(unavailable.error.code).toBe('TASK_UNAVAILABLE')
  })

  it('a cancelled turn signal does not kill the background task', async () => {
    const { exec, registry, source } = makeHarness()
    const controller = new AbortController()
    const tool = createRunCommandTool({ tasks: source })
    const ctx: ToolContext = {
      sessionId: 's_test',
      turnId: 't_test',
      callId: 'c_test',
      workspaceRoot: '/workspace',
      grantedPaths: [],
      signal: controller.signal,
      log: new FakeLogger(),
      ports: {
        fs: {} as ToolContext['ports']['fs'],
        exec: {} as ToolContext['ports']['exec'],
        http: {} as ToolContext['ports']['http'],
        store: {} as ToolContext['ports']['store'],
      },
    }
    const result = await tool.execute({ command: 'sleep 5', runInBackground: true }, ctx)
    if (!result.ok) throw new Error('expected the start to succeed')
    controller.abort()
    expect(registry.get('task_1').status).toBe('running')
    exec.exit('task_1', 0)
    expect(registry.get('task_1').status).toBe('completed')
  })
})

describe('task-output (builtin.md, card C33)', () => {
  it('returns the slice plus the record facts', async () => {
    const { source, ctx } = makeHarness({ file: 'hi\n' })
    const runner = createRunCommandTool({ tasks: source })
    await runner.execute({ command: 'echo hi', runInBackground: true }, ctx())
    const tool = createTaskOutputTool(source)
    const result = await tool.execute({ taskId: 'task_1' }, ctx())
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(result.output).toMatchObject({
      taskId: 'task_1',
      command: 'echo hi',
      status: 'running',
      totalBytes: 3,
      offset: 0,
      text: 'hi\n',
      truncated: false,
    })
  })

  it('TASK_NOT_FOUND for unknown ids and TASK_UNAVAILABLE without wiring', async () => {
    const { source, ctx } = makeHarness()
    const missing = await createTaskOutputTool(source).execute({ taskId: 'task_9' }, ctx())
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error.code).toBe('TASK_NOT_FOUND')
    const unwired = await createTaskOutputTool().execute({ taskId: 'task_1' }, ctx())
    expect(unwired.ok).toBe(false)
    if (!unwired.ok) expect(unwired.error.code).toBe('TASK_UNAVAILABLE')
  })
})

describe('task-stop (builtin.md, card C33)', () => {
  it('stops a running task and reports cancelled; idempotent on finished tasks', async () => {
    const { exec, source, ctx } = makeHarness()
    const runner = createRunCommandTool({ tasks: source })
    await runner.execute({ command: 'sleep 5', runInBackground: true }, ctx())
    await runner.execute({ command: 'echo hi', runInBackground: true }, ctx())
    exec.exit('task_2', 0)

    const tool = createTaskStopTool(source)
    const stopped = await tool.execute({ taskId: 'task_1' }, ctx())
    if (!stopped.ok) throw new Error(`expected ok, got ${JSON.stringify(stopped)}`)
    expect(stopped.output).toEqual({ taskId: 'task_1', status: 'cancelled' })
    expect(exec.killedIds).toEqual(['task_1'])

    const finished = await tool.execute({ taskId: 'task_2' }, ctx())
    if (!finished.ok) throw new Error(`expected ok, got ${JSON.stringify(finished)}`)
    expect(finished.output).toEqual({ taskId: 'task_2', status: 'completed' })
    expect(exec.killedIds).toEqual(['task_1'])
  })

  it('TASK_NOT_FOUND for unknown ids and write capability', async () => {
    const { source, ctx } = makeHarness()
    const tool = createTaskStopTool(source)
    expect(tool.capability).toEqual({ effect: 'write', scope: 'workspace' })
    const missing = await tool.execute({ taskId: 'task_9' }, ctx())
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error.code).toBe('TASK_NOT_FOUND')
  })
})
