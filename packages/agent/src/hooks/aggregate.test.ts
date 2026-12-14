import { describe, expect, it } from 'vitest'

import { HookDefinitionSchema } from '@infinia/v2-protocol'
import type { HookDefinition, HookInput, HookRunResult } from '@infinia/v2-protocol'

import { hookContribution, matchingHooks, runEventHooks } from './aggregate.js'
import type { HooksPort } from './port.js'

/**
 * Aggregation tests (specs/hooks/SPEC.md E1–E5, card C16): pure decision
 * logic only — the port is a fake, no process is spawned here.
 */

/** Parses a definition so defaults (timeoutMs/enabled) are applied like the loader would. */
function def(id: string, event: HookDefinition['event'], matcher?: string, enabled = true): HookDefinition {
  return HookDefinitionSchema.parse({ id, event, command: ['echo', id], ...(matcher !== undefined ? { matcher } : {}), enabled })
}

/** Fake port: records call order and stdin payloads, answers from a script. */
interface PortRecord {
  ids: string[]
  inputs: HookInput[]
}

function fakePort(answer: (def: HookDefinition, input: HookInput, index: number) => Partial<HookRunResult>, record: PortRecord = { ids: [], inputs: [] }): HooksPort {
  let index = 0
  return {
    run: async (hookDef, input) => {
      record.ids.push(hookDef.id)
      record.inputs.push(input)
      const nth = index++
      return { hookId: hookDef.id, exitCode: 0, timedOut: false, output: null, stderr: '', ...answer(hookDef, input, nth) }
    },
  }
}

const BASE_INPUT = {
  event: 'PreToolUse' as const,
  sessionId: 's_1',
  turnId: 't_1',
  cwd: '/tmp/ws',
}

function run(definitions: readonly HookDefinition[], port: HooksPort, signal: AbortSignal = new AbortController().signal) {
  return runEventHooks({ definitions, port, input: { ...BASE_INPUT, toolName: 'read-file', toolInput: { path: 'src/a.ts' } }, signal })
}

describe('matchingHooks (E5)', () => {
  // The schema rejects an invalid regex source at load time (R1); the
  // matcher fallback below is runtime defense, so this one definition is
  // built raw on purpose.
  const badRegex = { id: 'bad-regex', event: 'PreToolUse', command: ['echo'], matcher: '(bad(', timeoutMs: 60_000, enabled: true } as unknown as HookDefinition
  const defs = [
    def('anchored', 'PreToolUse', '^read-'),
    def('disabled', 'PreToolUse', 'read', false),
    badRegex,
    def('all', 'PreToolUse'),
    def('other-tool', 'PreToolUse', '^write'),
    def('other-event', 'PostToolUse', 'read-file'),
  ]

  it('keeps event-equal, enabled, matcher-matching definitions in order', () => {
    expect(matchingHooks(defs, 'PreToolUse', 'read-file').map((hookDef) => hookDef.id)).toEqual(['anchored', 'all'])
  })

  it('an empty matcher source matches every tool name', () => {
    const anyTool = [def('loose', 'PreToolUse', '')]
    expect(matchingHooks(anyTool, 'PreToolUse', 'run-command').map((hookDef) => hookDef.id)).toEqual(['loose'])
  })
})

describe('hookContribution (R3)', () => {
  it('timeout is a failed ask', () => {
    expect(hookContribution('h1', { hookId: 'h1', exitCode: null, timedOut: true, output: null, stderr: '' })).toEqual({
      decision: 'ask',
      reason: 'hook h1 failed',
    })
  })

  it('exit code 2 is deny with the stderr as reason', () => {
    expect(hookContribution('h1', { hookId: 'h1', exitCode: 2, timedOut: false, output: null, stderr: 'forbidden' })).toEqual({
      decision: 'deny',
      reason: 'forbidden',
    })
  })

  it('exit code 2 with empty stderr falls back to a blocked reason', () => {
    expect(hookContribution('h1', { hookId: 'h1', exitCode: 2, timedOut: false, output: null, stderr: '' })).toEqual({
      decision: 'deny',
      reason: 'hook h1 blocked',
    })
  })

  it('a non-zero exit (or null) is a failed ask', () => {
    expect(hookContribution('h1', { hookId: 'h1', exitCode: 1, timedOut: false, output: null, stderr: 'boom' })).toEqual({
      decision: 'ask',
      reason: 'hook h1 failed',
    })
    expect(hookContribution('h1', { hookId: 'h1', exitCode: null, timedOut: false, output: null, stderr: 'spawn error' })).toEqual({
      decision: 'ask',
      reason: 'hook h1 failed',
    })
  })

  it('exit 0 without a parseable JSON object is a failed ask (fail closed)', () => {
    expect(hookContribution('h1', { hookId: 'h1', exitCode: 0, timedOut: false, output: null, stderr: '' })).toEqual({
      decision: 'ask',
      reason: 'hook h1 failed',
    })
  })

  it('a parsed output passes its decision, reason and updatedInput through', () => {
    expect(
      hookContribution('h1', {
        hookId: 'h1',
        exitCode: 0,
        timedOut: false,
        output: { decision: 'deny', reason: 'no', updatedInput: { path: 'b' } },
        stderr: '',
      }),
    ).toEqual({ decision: 'deny', reason: 'no', updatedInput: { path: 'b' } })
  })

  it('a parsed output without a decision is passthrough', () => {
    expect(hookContribution('h1', { hookId: 'h1', exitCode: 0, timedOut: false, output: { reason: 'noted' }, stderr: '' })).toEqual({
      decision: null,
      reason: 'noted',
    })
  })
})

describe('runEventHooks (E1–E4)', () => {
  it('E1: deny beats ask and allow; the first deny supplies the reason', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = fakePort((_hookDef, _input, nth) => {
      if (nth === 0) return { output: { decision: 'allow' } }
      if (nth === 1) return { exitCode: 2, stderr: 'second denies', output: { decision: 'deny', reason: 'from json' } }
      return { output: { decision: 'ask', reason: 'third asks' } }
    }, record)
    const outcome = await run([def('a', 'PreToolUse'), def('b', 'PreToolUse'), def('c', 'PreToolUse')], port)
    expect(outcome.decision).toBe('deny')
    // Exit 2 outranks the JSON decision of the same hook, and the first deny's reason wins.
    expect(outcome.reason).toBe('second denies')
    expect(record.ids).toEqual(['a', 'b', 'c'])
  })

  it('E3: every failure mode aggregates to ask with the failed reason', async () => {
    const port = fakePort((_hookDef, _input, nth) => {
      if (nth === 0) return { exitCode: 1, stderr: 'crash' }
      if (nth === 1) return { timedOut: true, exitCode: null }
      return { exitCode: 0, output: null } // bad/empty JSON
    })
    const outcome = await run([def('a', 'PreToolUse'), def('b', 'PreToolUse'), def('c', 'PreToolUse')], port)
    expect(outcome.decision).toBe('ask')
    expect(outcome.reason).toBe('hook a failed')
  })

  it('E3: ask beats allow when no deny is present', async () => {
    const port = fakePort((_hookDef, _input, nth) =>
      nth === 0 ? { output: { decision: 'ask', reason: 'slow down' } } : { output: { decision: 'allow' } },
    )
    const outcome = await run([def('a', 'PreToolUse'), def('b', 'PreToolUse')], port)
    expect(outcome.decision).toBe('ask')
    expect(outcome.reason).toBe('slow down')
  })

  it('E4: the last updatedInput wins and every hook still sees the ORIGINAL input', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = fakePort((_hookDef, _input, nth) => ({
      output: nth === 0 ? { updatedInput: { path: 'a' } } : { updatedInput: { path: 'b' } },
    }), record)
    const outcome = await run([def('a', 'PreToolUse'), def('b', 'PreToolUse')], port)
    expect(outcome.decision).toBeNull()
    expect(outcome.updatedInput).toEqual({ path: 'b' })
    expect(record.inputs.map((input) => input.toolInput)).toEqual([{ path: 'src/a.ts' }, { path: 'src/a.ts' }])
    expect(record.inputs.every((input) => input.hookId === input.hookId)).toBe(true)
    expect(record.inputs[0]?.hookId).toBe('a')
    expect(record.inputs[1]?.hookId).toBe('b')
  })

  it('updatedInput is stripped on non-PreToolUse events (R3.5)', async () => {
    const port = fakePort(() => ({ output: { updatedInput: { path: 'b' } } }))
    const outcome = await runEventHooks({
      definitions: [def('a', 'PostToolUse')],
      port,
      input: { event: 'PostToolUse', sessionId: 's_1', turnId: 't_1', cwd: '/tmp/ws', toolName: 'read-file', toolResult: { ok: true } },
      signal: new AbortController().signal,
    })
    expect(outcome.decision).toBeNull()
    expect(outcome.updatedInput).toBeUndefined()
  })

  it('a port rejection is a failed ask (R4)', async () => {
    const port: HooksPort = {
      run: async () => {
        throw new Error('contract violation')
      },
    }
    const outcome = await run([def('a', 'PreToolUse')], port)
    expect(outcome.decision).toBe('ask')
    expect(outcome.reason).toBe('hook a failed')
  })

  it('an already-aborted signal skips the whole chain (R4)', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const controller = new AbortController()
    controller.abort()
    const outcome = await run([def('a', 'PreToolUse')], fakePort(() => ({}), record), controller.signal)
    expect(record.ids).toEqual([])
    expect(outcome.decision).toBeNull()
  })

  it('no matching definitions yields passthrough without touching the port', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const outcome = await run([], fakePort(() => ({}), record))
    expect(record.ids).toEqual([])
    expect(outcome).toEqual({ decision: null })
  })
})
