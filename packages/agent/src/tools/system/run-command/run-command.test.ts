import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'

import type { ToolContext } from '../../types.js'
import { trimPortsFor } from '../../sandbox-ports.js'
import {
  RUN_COMMAND_MAX_TIMEOUT_MS,
  RUN_COMMAND_OUTPUT_LIMIT_BYTES,
  createRunCommandTool,
} from './index.js'

/** Harness: a tool wired to a recording exec fake plus inert sibling ports. */
function makeHarness(exec?: FakeExecPort): { ctx: ToolContext; exec: FakeExecPort } {
  const chosen = exec ?? new FakeExecPort()
  const ctx: ToolContext = {
    sessionId: 's_test',
    turnId: 't_test',
    callId: 'c_test',
    workspaceRoot: '/workspace',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: {
      fs: new FakeFsPort(),
      exec: chosen,
      http: new FakeHttpPort(),
      store: new FakeStorePort(),
    },
  }
  return { ctx, exec: chosen }
}

/** Unwraps the single recorded exec call, failing loudly when absent. */
function expectSingleCall(exec: FakeExecPort): FakeExecPort['calls'][number] {
  const call = exec.calls[0]
  if (call === undefined) throw new Error('expected one recorded exec call')
  return call
}

describe('run-command (builtin.md examples)', () => {
  it('positive 1: `echo hi` returns captured stdout with exit 0', async () => {
    const { ctx, exec } = makeHarness()
    exec.enqueue({ stdout: 'hi\n', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    const result = await createRunCommandTool().execute({ command: 'echo hi' }, ctx)
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(result.output).toEqual({
      command: 'echo hi',
      stdout: 'hi\n',
      stderr: '',
      exitCode: 0,
      truncated: false,
    })
  })

  it('positive 2: a non-zero exit code is a success, not an error', async () => {
    const { ctx, exec } = makeHarness()
    exec.enqueue({ stdout: '', stderr: '', exitCode: 3, timedOut: false, truncated: false })
    const result = await createRunCommandTool().execute({ command: 'exit 3' }, ctx)
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(result.output).toMatchObject({ command: 'exit 3', exitCode: 3, truncated: false })
  })

  it('negative 1: a timeout is terminated and reported as COMMAND_TIMEOUT', async () => {
    const { ctx, exec } = makeHarness()
    exec.enqueue({ stdout: '', stderr: '', exitCode: 124, timedOut: true, truncated: false })
    const result = await createRunCommandTool().execute({ command: 'sleep 30', timeoutMs: 1000 }, ctx)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('COMMAND_TIMEOUT')
    expect(result.error.message).toContain('1000')
    const call = expectSingleCall(exec)
    expect(call.options.timeoutMs).toBe(1000)
    expect(call.options.cwd).toBe('/workspace')
    expect(call.command).toBe('sleep 30')
  })

  it('negative 2: a missing executable is reported as COMMAND_NOT_FOUND', async () => {
    const { ctx, exec } = makeHarness()
    exec.enqueue({
      stdout: '',
      stderr: 'sh: 1: definitely-not-a-cmd: not found',
      exitCode: 127,
      timedOut: false,
      truncated: false,
    })
    const result = await createRunCommandTool().execute({ command: 'definitely-not-a-cmd' }, ctx)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('COMMAND_NOT_FOUND')
    expect(result.error.message).toContain('definitely-not-a-cmd')
  })
})

describe('run-command (whitelist, limits, schema)', () => {
  it('passes only whitelisted environment variables through to the port', async () => {
    const { ctx, exec } = makeHarness()
    const tool = createRunCommandTool({
      execEnv: { PATH: '/usr/bin:/bin', HOME: '/home/me', SHELL: '/bin/zsh', AWS_SECRET: 'leak', NOPE: 'x' },
    })
    exec.enqueue({ stdout: '', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    await tool.execute({ command: 'env' }, ctx)
    const call = expectSingleCall(exec)
    expect(Object.keys(call.options.env).sort()).toEqual(['HOME', 'PATH', 'SHELL'])
    expect(call.options.env['PATH']).toBe('/usr/bin:/bin')
  })

  it('defaults the timeout to 60 s and clamps the range at 1–600 s', async () => {
    const { ctx, exec } = makeHarness()
    const tool = createRunCommandTool()
    const ok = { stdout: '', stderr: '', exitCode: 0, timedOut: false, truncated: false }
    exec.enqueue(ok)
    exec.enqueue(ok)
    exec.enqueue(ok)
    await tool.execute({ command: 'a' }, ctx)
    await tool.execute({ command: 'b', timeoutMs: 0 }, ctx)
    await tool.execute({ command: 'c', timeoutMs: 999_999 }, ctx)
    expect(exec.calls.map((call) => call.options.timeoutMs)).toEqual([
      60_000,
      1,
      RUN_COMMAND_MAX_TIMEOUT_MS,
    ])
  })

  it('requests the 1 MiB output cap and forwards the truncation marker', async () => {
    const { ctx, exec } = makeHarness()
    exec.enqueue({
      stdout: 'a'.repeat(2048),
      stderr: '',
      exitCode: 0,
      timedOut: false,
      truncated: true,
    })
    const result = await createRunCommandTool().execute({ command: 'big' }, ctx)
    const call = expectSingleCall(exec)
    expect(call.options.outputLimitBytes).toBe(RUN_COMMAND_OUTPUT_LIMIT_BYTES)
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(result.output).toMatchObject({ truncated: true })
  })

  it('hands the turn signal to the port so cancellation kills the process', async () => {
    const { ctx, exec } = makeHarness()
    exec.enqueue({ stdout: '', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    await createRunCommandTool().execute({ command: 'x' }, ctx)
    expect(expectSingleCall(exec).options.signal).toBe(ctx.signal)
  })

  it('rejects an empty command (schema) and runs from the workspace root', () => {
    const tool = createRunCommandTool()
    expect(tool.inputSchema.safeParse({ command: '' }).success).toBe(false)
    expect(tool.inputSchema.safeParse({ command: 'ls', timeoutMs: 1.5 }).success).toBe(false)
    expect(tool.capability).toEqual({ effect: 'execute', scope: 'workspace' })
  })

  it('target is the command and the summary follows builtin.md', async () => {
    const { ctx, exec } = makeHarness()
    exec.enqueue({ stdout: '', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    const tool = createRunCommandTool()
    expect(tool.target?.({ command: 'yarn test' })).toBe('yarn test')
    const result = await tool.execute({ command: 'echo hi' }, ctx)
    if (!result.ok) throw new Error('expected ok')
    expect(tool.summarize?.(result.output)).toBe('ran echo hi (exit 0)')
  })

  it('capabilityOf computes the effect per command (builtin.md 动态能力〔2026-12-04 补〕)', () => {
    const tool = createRunCommandTool()
    expect(tool.capability).toEqual({ effect: 'execute', scope: 'workspace' }) // static declaration unchanged
    expect(tool.capabilityOf?.({ command: 'ls -la && cat package.json' })).toEqual({
      effect: 'read',
      scope: 'workspace',
    })
    expect(tool.capabilityOf?.({ command: 'ls; rm -rf build' })).toEqual({
      effect: 'execute',
      scope: 'workspace',
    })
    expect(tool.capabilityOf?.({ command: "echo 'hi" })).toEqual({ effect: 'execute', scope: 'workspace' }) // fail closed
  })
})

describe('run-command under the read-only sandbox (builtin.md 错例〔2026-12-13 补 · 代码审查〕)', () => {
  it('a command judged read is refused by the sandbox ports as PERMISSION_DENIED, not TOOL_CRASHED', async () => {
    const base = makeHarness()
    const ctx: ToolContext = { ...base.ctx, ports: trimPortsFor(base.ctx.ports, 'read-only') }
    const result = await createRunCommandTool().execute({ command: 'ls -la' }, ctx)
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: 'the command "ls -la" was not run: the read-only sandbox does not run commands',
      },
    })
    expect(base.exec.calls).toHaveLength(0)
  })
})
