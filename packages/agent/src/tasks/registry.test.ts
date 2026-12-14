import { describe, expect, it } from 'vitest'

import { FakeBackgroundExecPort, FakeClock, FakeLogger, FakeTaskOutputReader } from '@infinia/v2-protocol'

import { TaskRegistryError } from './types.js'
import type { TaskRegistry } from './types.js'
import { TaskRegistryImpl } from './registry.js'

/** Harness: one registry over a fake exec port and an in-memory log file. */
function makeRegistry(options?: { file?: string; readerFails?: Error }) {
  const clock = new FakeClock(Date.parse('2026-12-02T08:00:00.000Z'))
  const exec = new FakeBackgroundExecPort()
  const reader = new FakeTaskOutputReader(options?.file ?? '', options?.readerFails ?? null)
  const finished: Array<{ record: ReturnType<TaskRegistry['get']>; tail: string }> = []
  const registry: TaskRegistry = new TaskRegistryImpl({
    sessionId: 's_1',
    exec,
    reader,
    clock,
    onFinished: (record, tail) => {
      finished.push({ record: registry.get(record.taskId), tail })
    },
  })
  return { clock, exec, reader, registry, finished }
}

function start(registry: TaskRegistry, command = 'echo hi'): string {
  return registry.start({ toolCallId: 'c_1', command, env: { PATH: '/bin' }, cwd: '/workspace' }).taskId
}

describe('TaskRegistry (builtin.md「后台任务生命周期」, card C33)', () => {
  it('start returns immediately with a task id, the log path and a running record', () => {
    const { exec, registry } = makeRegistry()
    const started = registry.start({ toolCallId: 'c_1', command: 'npm run build', env: {}, cwd: '/ws' })
    expect(started.status).toBe('running')
    expect(started.taskId).toBe('task_1')
    expect(started.outputPath).toBe('/data/tasks/s_1/task_1.log')
    const record = registry.get('task_1')
    expect(record.status).toBe('running')
    expect(record.command).toBe('npm run build')
    expect(record.toolCallId).toBe('c_1')
    expect(record.sessionId).toBe('s_1')
    expect(record.startedAt).toBe('2026-12-02T08:00:00.000Z')
    expect(record.outputPath).toBe('/data/tasks/s_1/task_1.log')
    expect(record.summary).toBe('running npm run build')
    // The port got exactly one spawn with the resolved output path.
    expect(exec.calls).toHaveLength(1)
    expect(exec.calls[0]?.input.outputPath).toBe('/data/tasks/s_1/task_1.log')
    expect(exec.calls[0]?.input.taskId).toBe('task_1')
  })

  it('completion updates status, exit code, endedAt, summary and fires onFinished once with the tail', async () => {
    const { clock, exec, registry, finished } = makeRegistry({ file: 'build ok\n' })
    const taskId = start(registry, 'npm run build')
    clock.advance(5000)
    exec.exit(taskId, 0)
    const record = registry.get(taskId)
    expect(record.status).toBe('completed')
    expect(record.exitCode).toBe(0)
    expect(record.endedAt).toBe('2026-12-02T08:00:05.000Z')
    expect(record.summary).toBe('ran npm run build (exit 0)')
    // onFinished fires once, after the tail read, with the last ≤800 chars.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(finished).toHaveLength(1)
    expect(finished[0]?.tail).toBe('build ok\n')
    expect(finished[0]?.record.status).toBe('completed')
  })

  it('a non-zero exit marks the record failed', () => {
    const { exec, registry } = makeRegistry()
    const taskId = start(registry, 'make test')
    exec.exit(taskId, 2)
    expect(registry.get(taskId)).toMatchObject({ status: 'failed', exitCode: 2 })
  })

  it('the fourth concurrent task fails with TASK_LIMIT; finishing one frees the slot', () => {
    const { exec, registry } = makeRegistry()
    const ids = [start(registry, 'a'), start(registry, 'b'), start(registry, 'c')]
    expect(() => start(registry, 'd')).toThrowError(TaskRegistryError)
    try {
      registry.start({ toolCallId: 'c_4', command: 'd', env: {}, cwd: '/ws' })
    } catch (error) {
      expect((error as TaskRegistryError).code).toBe('TASK_LIMIT')
    }
    exec.exit(ids[0] as string, 0)
    expect(start(registry, 'd')).toBe('task_4')
  })

  it('record cap of 20 drops the oldest finished record, never a running one', () => {
    const { exec, registry } = makeRegistry()
    const first = start(registry, 'oldest')
    exec.exit(first, 0)
    for (let index = 0; index < 19; index += 1) {
      const id = start(registry, `n${String(index)}`)
      exec.exit(id, 0)
    }
    // At exactly 20 records nothing is dropped yet — the drop happens on the
    // NEXT start, which evicts the oldest finished record and stays at 20.
    expect(registry.list()).toHaveLength(20)
    expect(registry.get(first).taskId).toBe('task_1')
    const next = start(registry, 'next')
    expect(next).toBe('task_21')
    exec.exit(next, 0)
    expect(registry.list()).toHaveLength(20)
    expect(() => registry.get(first)).toThrowError(TaskRegistryError)
    try {
      registry.get(first)
    } catch (error) {
      expect((error as TaskRegistryError).code).toBe('TASK_NOT_FOUND')
    }
    // Running records are never dropped: fill to the cap with 3 running
    // records, then keep churning start/exit pairs — every drop takes an
    // oldest FINISHED record and the running ones survive.
    const runningIds = [start(registry, 'r0'), start(registry, 'r1'), start(registry, 'r2')]
    expect(registry.list()).toHaveLength(20)
    exec.exit(runningIds[0] as string, 0)
    for (let index = 0; index < 5; index += 1) {
      const id = start(registry, `f${String(index)}`)
      exec.exit(id, 0)
    }
    expect(registry.list()).toHaveLength(20)
    for (const id of runningIds.slice(1)) expect(registry.get(id).status).toBe('running')
  })

  it('readOutput returns the reader slice plus the record facts', async () => {
    const { registry } = makeRegistry({ file: 'hi\n' })
    const taskId = start(registry, 'echo hi')
    const view = await registry.readOutput(taskId, 0, 8192)
    expect(view).toMatchObject({
      taskId,
      command: 'echo hi',
      status: 'running',
      totalBytes: 3,
      offset: 0,
      text: 'hi\n',
      truncated: false,
    })
    const window = await registry.readOutput(taskId, 1, 1)
    expect(window).toMatchObject({ text: 'i', truncated: true })
  })

  it('readOutput clamps its window and reports TASK_NOT_FOUND / TASK_OUTPUT_UNAVAILABLE', async () => {
    const { registry } = makeRegistry({ file: 'abcdef' })
    const taskId = start(registry)
    const clamped = await registry.readOutput(taskId, -5, 999_999)
    expect(clamped.offset).toBe(0)
    expect(clamped.truncated).toBe(false)
    const failing = makeRegistry({ readerFails: new Error('file gone') })
    const failingId = start(failing.registry)
    await expect(failing.registry.readOutput('task_9', 0, 10)).rejects.toMatchObject({ code: 'TASK_NOT_FOUND' })
    await expect(failing.registry.readOutput(failingId, 0, 10)).rejects.toMatchObject({ code: 'TASK_OUTPUT_UNAVAILABLE' })
  })

  it('stop kills a running task, records cancelled, and a late exit only backfills the code', () => {
    const { exec, registry } = makeRegistry()
    const taskId = start(registry, 'sleep 5')
    const record = registry.stop(taskId)
    expect(record.status).toBe('cancelled')
    expect(exec.killedIds).toEqual([taskId])
    exec.exit(taskId, 143)
    const after = registry.get(taskId)
    expect(after.status).toBe('cancelled')
    expect(after.exitCode).toBe(143)
  })

  it('stop on a finished task is idempotent and does not kill', () => {
    const { exec, registry } = makeRegistry()
    const taskId = start(registry, 'echo hi')
    exec.exit(taskId, 0)
    expect(registry.stop(taskId)).toMatchObject({ status: 'completed' })
    expect(exec.killedIds).toEqual([])
  })

  it('killAll kills every running task and marks them cancelled (runtime close)', () => {
    const { exec, registry } = makeRegistry()
    const done = start(registry, 'a')
    exec.exit(done, 0)
    const one = start(registry, 'b')
    const two = start(registry, 'c')
    registry.killAll()
    expect(exec.killedIds.sort()).toEqual([one, two].sort())
    expect(registry.get(one).status).toBe('cancelled')
    expect(registry.get(two).status).toBe('cancelled')
  })

  it('list returns the records newest-first', () => {
    const { registry } = makeRegistry()
    start(registry, 'a')
    start(registry, 'b')
    expect(registry.list().map((record) => record.taskId)).toEqual(['task_2', 'task_1'])
  })

  it('an unreadable output file degrades the wake tail to a marker instead of failing', async () => {
    const { exec, registry, finished } = makeRegistry({ readerFails: new Error('enoent') })
    const taskId = start(registry, 'echo hi')
    exec.exit(taskId, 0)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(finished).toHaveLength(1)
    expect(finished[0]?.tail).toBe('(could not read the output file)')
  })
})
