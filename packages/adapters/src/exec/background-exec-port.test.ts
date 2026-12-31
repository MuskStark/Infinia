/// <reference types="node" />

import { mkdtempSync, readFileSync, statSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createNodeBackgroundExecPort } from './background-exec-port.js'
import { createNodeTaskOutputReader } from './task-output-reader.js'

/**
 * Adapter tests (card C33): a real short `node -e` process writing to the log
 * proves the spawn → file → exit contract, including the kill path.
 */

const workdirs: string[] = []

function makeWorkdir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'infinia-tasks-'))
  workdirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of workdirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const NODE = JSON.stringify(process.execPath)

describe('createNodeBackgroundExecPort (card C33)', () => {
  it('outputPathFor places the log under <root>/tasks/<sessionId>/<taskId>.log', () => {
    const dir = makeWorkdir()
    const port = createNodeBackgroundExecPort({ root: dir })
    const output = port.outputPathFor('s_1', 'task_7')
    expect(output).toBe(path.join(dir, 'tasks', 's_1', 'task_7.log'))
    expect(output.startsWith(dir)).toBe(true)
  })

  it('creates the log file before the process writes and reports the real exit', async () => {
    const dir = makeWorkdir()
    const port = createNodeBackgroundExecPort({ root: dir })
    const taskId = 'task_1'
    const outputPath = port.outputPathFor('s_1', taskId)
    const exits: number[] = []
    const handle = port.spawn(
      { taskId, command: `${NODE} -e "process.stdout.write('line one\\n'); process.stderr.write('err line\\n')"`, cwd: dir, env: { PATH: process.env['PATH'] ?? '' }, outputPath },
      (exit) => exits.push(exit.exitCode),
    )
    expect(handle.taskId).toBe(taskId)
    // The path is readable immediately, before any byte has been written.
    expect(statSync(outputPath).isFile()).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(exits).toEqual([0])
    expect(readFileSync(outputPath, 'utf8')).toContain('line one')
    expect(readFileSync(outputPath, 'utf8')).toContain('err line')
  })

  it('caps the log and marks the truncation (〔2026-12-29 补 · 安全审查〕)', async () => {
    const dir = makeWorkdir()
    const port = createNodeBackgroundExecPort({ root: dir })
    const taskId = 'task_cap'
    const outputPath = port.outputPathFor('s_cap', taskId)
    const exits: number[] = []
    const big = 'x'.repeat(1024)
    // ~24 MiB of output in 1 KiB lines: past the cap, the rest is dropped.
    port.spawn({ taskId, command: `${NODE} -e "const b='${big}\\n';for(let i=0;i<24000;i++)process.stdout.write(b)"`, cwd: dir, env: {}, outputPath }, (exit) => exits.push(exit.exitCode))
    await new Promise((resolve) => setTimeout(resolve, 4000))
    expect(exits).toEqual([0])
    const size = statSync(outputPath).size
    expect(size).toBeLessThanOrEqual(16 * 1024 * 1024 + 256)
    expect(readFileSync(outputPath, 'utf8').endsWith('the task log reached its size limit\n')).toBe(true)
  }, 15_000)

  it('removeSession deletes the session log directory and only that one', async () => {
    const dir = makeWorkdir()
    const port = createNodeBackgroundExecPort({ root: dir })
    const keep = port.outputPathFor('s_keep', 'task_1')
    const gone = port.outputPathFor('s_gone', 'task_1')
    for (const [taskId, outputPath] of [['task_1', keep], ['task_1', gone]] as const) {
      port.spawn({ taskId, command: `${NODE} -e "process.stdout.write('hi')"`, cwd: dir, env: {}, outputPath }, () => {})
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
    port.removeSession('s_gone')
    expect(statSync(keep).isFile()).toBe(true)
    expect(() => statSync(gone)).toThrow()
    // An unsafe session id never resolves to a path.
    expect(() => port.removeSession('../')).not.toThrow()
    expect(statSync(keep).isFile()).toBe(true)
  })

  it('kill terminates a long-running process and reports a signal exit', async () => {
    const dir = makeWorkdir()
    const port = createNodeBackgroundExecPort({ root: dir })
    const outputPath = port.outputPathFor('s_1', 'task_2')
    const exits: number[] = []
    const handle = port.spawn(
      { taskId: 'task_2', command: `${NODE} -e "setInterval(() => {}, 1000)"`, cwd: dir, env: { PATH: process.env['PATH'] ?? '' }, outputPath },
      (exit) => exits.push(exit.exitCode),
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(exits).toEqual([])
    handle.kill()
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(exits).toHaveLength(1)
    expect(exits[0]).toBeGreaterThan(128) // 128 + signal (SIGTERM/SIGKILL)
  })

  it('a command that cannot spawn reports a non-zero exit and does not hang', async () => {
    const dir = makeWorkdir()
    const port = createNodeBackgroundExecPort({ root: dir })
    const exits: number[] = []
    port.spawn(
      { taskId: 'task_3', command: 'definitely-not-a-command-xyz', cwd: dir, env: { PATH: '/nonexistent' }, outputPath: port.outputPathFor('s_1', 'task_3') },
      (exit) => exits.push(exit.exitCode),
    )
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(exits).toHaveLength(1)
    expect(exits[0]).not.toBe(0)
  })
})

describe('createNodeTaskOutputReader (card C33)', () => {
  it('reads a byte window with totalBytes and the truncated flag', async () => {
    const dir = makeWorkdir()
    const file = path.join(dir, 'out.log')
    writeFileSync(file, 'abcdefghij', 'utf8')
    const reader = createNodeTaskOutputReader()
    await expect(reader.readSlice(file, 0, 4)).resolves.toEqual({ text: 'abcd', totalBytes: 10, truncated: true })
    await expect(reader.readSlice(file, 8, 100)).resolves.toEqual({ text: 'ij', totalBytes: 10, truncated: false })
    await expect(reader.readSlice(file, 0, 0)).resolves.toEqual({ text: '', totalBytes: 10, truncated: true })
  })

  it('rejects for a missing file', async () => {
    const reader = createNodeTaskOutputReader()
    await expect(reader.readSlice('/nonexistent/path/out.log', 0, 10)).rejects.toThrow()
  })
})
