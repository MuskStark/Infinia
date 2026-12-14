/// <reference types="node" />

import { describe, expect, it } from 'vitest'

import { createNodeHooksPort } from './hooks-port.js'
import { HookDefinitionSchema } from '@infinia/v2-protocol'
import type { HookDefinition, HookInput } from '@infinia/v2-protocol'

/**
 * Node hooks-port adapter tests (specs/hooks/SPEC.md E13, card C16): real
 * child processes via `process.execPath -e` scripts — JSON decision output,
 * exit code 2 blocking, timeout kill, abort kill and spawn failure.
 */

const port = createNodeHooksPort()

/** The port contract requires a signal; these tests never abort. */
const NEVER_ABORTED = new AbortController().signal

function hookDef(command: string[], timeoutMs?: number): HookDefinition {
  return HookDefinitionSchema.parse({ id: 'h1', event: 'PreToolUse', command, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
}

function hookInput(cwd = process.cwd()): HookInput {
  return {
    event: 'PreToolUse',
    hookId: 'h1',
    sessionId: 's_1',
    turnId: 't_1',
    toolName: 'read-file',
    toolInput: { path: 'src/a.ts' },
    cwd,
  }
}

describe('node hooks port adapter', () => {
  it('E13: parses a JSON decision printed on stdout', async () => {
    const script = `console.log(JSON.stringify({ decision: 'allow', reason: 'fine' }))`
    const result = await port.run(hookDef([process.execPath, '-e', script]), hookInput(), NEVER_ABORTED)
    expect(result.hookId).toBe('h1')
    expect(result.exitCode).toBe(0)
    expect(result.timedOut).toBe(false)
    expect(result.output).toEqual({ decision: 'allow', reason: 'fine' })
  })

  it('E13: prose on stdout (a banner, a deprecation notice) is no decision, never a crash', async () => {
    // The parse runs inside the child's close handler: a throw there is an
    // unhandled rejection that takes the host process down.
    const script = `console.log('warn: deprecated option --foo'); process.exit(0)`
    const result = await port.run(hookDef([process.execPath, '-e', script]), hookInput(), NEVER_ABORTED)
    expect(result.exitCode).toBe(0)
    expect(result.output).toBeNull()
  })

  it('E13: exit code 2 keeps the stderr as the deny reason', async () => {
    const script = `console.error('forbidden'); process.exit(2)`
    const result = await port.run(hookDef([process.execPath, '-e', script]), hookInput(), NEVER_ABORTED)
    expect(result.exitCode).toBe(2)
    expect(result.timedOut).toBe(false)
    expect(result.stderr).toContain('forbidden')
    expect(result.output).toBeNull()
  })

  it('E13: a hook sleeping past the timeout is killed and reported timedOut', async () => {
    const script = `setTimeout(() => console.log('late'), 60_000)`
    const result = await port.run(hookDef([process.execPath, '-e', script], 300), hookInput(), NEVER_ABORTED)
    expect(result.timedOut).toBe(true)
    expect(result.output).toBeNull()
  }, 10_000)

  it('E13: an aborted signal kills the child and resolves with exitCode null', async () => {
    const script = `setTimeout(() => {}, 60_000)`
    const controller = new AbortController()
    const pending = port.run(hookDef([process.execPath, '-e', script], 60_000), hookInput(), controller.signal)
    controller.abort()
    const result = await pending
    expect(result.timedOut).toBe(false)
    expect(result.exitCode).toBeNull()
  }, 10_000)

  it('E13: a missing executable resolves exitCode null with the spawn error on stderr', async () => {
    const result = await port.run(hookDef(['definitely-not-a-real-binary-xyz']), hookInput(), NEVER_ABORTED)
    expect(result.exitCode).toBeNull()
    expect(result.timedOut).toBe(false)
    expect(result.stderr).not.toBe('')
  })

  it('R9/R10: stdin receives the full HookInput JSON; the child runs in input.cwd', async () => {
    const script = `
      let raw = '';
      process.stdin.on('data', (chunk) => { raw += chunk });
      process.stdin.on('end', () => {
        const input = JSON.parse(raw);
        console.log(JSON.stringify({
          decision: 'allow',
          reason: JSON.stringify({ event: input.event, hookId: input.hookId, toolName: input.toolName, toolInput: input.toolInput, cwdSeen: process.cwd() })
        }));
      });
    `
    // process.cwd() is symlink-resolved, so the child's process.cwd() must
    // equal it verbatim (tmpdir() would differ by the macOS /var prefix).
    const cwd = process.cwd()
    const result = await port.run(hookDef([process.execPath, '-e', script]), hookInput(cwd), NEVER_ABORTED)
    expect(result.output?.decision).toBe('allow')
    const echoed = JSON.parse(result.output?.reason ?? '{}') as Record<string, unknown>
    expect(echoed.event).toBe('PreToolUse')
    expect(echoed.hookId).toBe('h1')
    expect(echoed.toolName).toBe('read-file')
    expect(echoed.toolInput).toEqual({ path: 'src/a.ts' })
    expect(echoed.cwdSeen).toBe(cwd)
  })

  it('R10: stderr is truncated to the first 2000 characters', async () => {
    const script = `console.error('x'.repeat(5000)); process.exit(3)`
    const result = await port.run(hookDef([process.execPath, '-e', script]), hookInput(), NEVER_ABORTED)
    expect(result.stderr.length).toBe(2000)
    expect(result.stderr).toBe('x'.repeat(2000))
  })
})
