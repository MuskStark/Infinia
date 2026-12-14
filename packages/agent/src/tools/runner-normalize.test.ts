import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakePermissionBroker,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { Effect, Event, Logger } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import type { Sandbox } from '../permission/index.js'
import { runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from './runner.js'
import { ToolRegistry } from './registry.js'
import type { Tool } from './types.js'

/**
 * Runner-level input-normalization tests (specs/tools/SPEC.md R17–R20, card
 * C5): every fixable model mistake becomes a tool error or succeeds — never a
 * failed turn. Pure-function unit coverage lives in normalize.test.ts; these
 * tests pin the runner pipeline behavior end to end, one per spec rule.
 */

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

// --- harness -------------------------------------------------------------------

/** Records the exact input each execution received (JSON, for readability). */
interface InputRecorder {
  inputs: unknown[]
}

function makeStrictTool<I>(options: {
  name: string
  schema: z.ZodType<I>
  aliases?: Readonly<Record<string, string>>
  effect?: Effect
}, recorder: InputRecorder): Tool<I> {
  return {
    name: options.name,
    description: 'Strict-schema fixture tool for normalization tests.',
    inputSchema: options.schema,
    ...(options.aliases !== undefined ? { aliases: options.aliases } : {}),
    capability: { effect: options.effect ?? 'read', scope: 'workspace' },
    async execute(input: I): Promise<{ ok: true; output: I }> {
      recorder.inputs.push(input)
      return { ok: true, output: input }
    },
  }
}

interface HarnessOptions {
  sandbox?: Sandbox
  register?: (registry: ToolRegistry) => void
}

interface Harness {
  run(request: ToolCallRequest): Promise<ToolRunOutcome>
}

function makeHarness(options: HarnessOptions = {}): Harness {
  const clock = new FakeClock()
  const registry = new ToolRegistry()
  options.register?.(registry)
  let next = 1
  const log: Logger = new FakeLogger()
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: new FakePermissionBroker(clock), clock }),
    clock,
    nextSeq: () => next++,
    sandbox: options.sandbox ?? 'workspace-write',
    policy: 'on-request',
    rules: [],
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
  }
  const base: ToolRunBase = {
    sessionId: SESSION,
    turnId: TURN,
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log,
  }
  return { run: (request) => runToolCall(request, base, deps) }
}

function payloadOf(event: Event | undefined): Record<string, unknown> {
  return (event?.payload ?? {}) as Record<string, unknown>
}

// --- fixtures ------------------------------------------------------------------

/** read-file stand-in with the builtin.md field shapes (strict object). */
function makePathTool(recorder: InputRecorder): Tool<{ path: string }> {
  return makeStrictTool(
    { name: 'read-file', schema: z.strictObject({ path: z.string() }) },
    recorder,
  )
}

/** list-dir stand-in: both fields have defaults (builtin.md). */
function makeListDirTool(
  recorder: InputRecorder,
  aliases?: Readonly<Record<string, string>>,
): Tool<{ dir: string; depth: number }> {
  return makeStrictTool(
    {
      name: 'list-dir',
      schema: z.strictObject({ dir: z.string().default('.'), depth: z.number().int().default(1) }),
      ...(aliases !== undefined ? { aliases } : {}),
    },
    recorder,
  )
}

/** run-command stand-in with the optional integer field (builtin.md field shapes). */
function makeRunCommandTool(
  recorder: InputRecorder,
): Tool<{ command: string; timeoutMs?: number | undefined }> {
  return makeStrictTool(
    { name: 'run-command', schema: z.strictObject({ command: z.string(), timeoutMs: z.number().int().optional() }) },
    recorder,
  )
}

// --- tests ---------------------------------------------------------------------

describe('runToolCall input normalization (SPEC.md R17–R20)', () => {
  it('R17: a UTF-8 BOM is stripped and the call executes normally', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({ register: (r) => r.register(makePathTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '\uFEFF{"path":"src/a.ts"}' })

    expect(recorder.inputs).toEqual([{ path: 'src/a.ts' }])
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.completed',
    ])
    expect(payloadOf(outcome.events[0]).input).toEqual({ path: 'src/a.ts' })
  })

  it('R17: whitespace-only arguments become {} and schema defaults apply', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({ register: (r) => r.register(makeListDirTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'list-dir', argumentsText: '   ' })

    expect(recorder.inputs).toEqual([{ dir: '.', depth: 1 }])
    expect(outcome.events[outcome.events.length - 1]?.type).toBe('tool.call.completed')
    expect(payloadOf(outcome.events[0]).input).toEqual({ dir: '.', depth: 1 })
  })

  it('R17: a missing final brace is repaired and the call executes', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({ register: (r) => r.register(makePathTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"' })

    expect(recorder.inputs).toEqual([{ path: 'src/a.ts' }])
    expect(outcome.events[outcome.events.length - 1]?.type).toBe('tool.call.completed')
  })

  it('R17: nested missing braces are repaired within the two-attempt budget', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({
      register: (r) =>
        r.register(
          makeStrictTool(
            { name: 'read-file', schema: z.strictObject({ outer: z.object({ inner: z.number() }) }) },
            recorder,
          ),
        ),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"outer":{"inner":1' })

    expect(recorder.inputs).toEqual([{ outer: { inner: 1 } }])
    expect(outcome.events[outcome.events.length - 1]?.type).toBe('tool.call.completed')
  })

  it('R17: unparsable text yields INVALID_ARGUMENTS_JSON tool error and the turn continues', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({ register: (r) => r.register(makePathTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: 'not json at all' })

    expect(recorder.inputs).toEqual([])
    expect(outcome.events).toHaveLength(1)
    expect(outcome.events[0]?.type).toBe('tool.call.failed')
    expect(payloadOf(outcome.events[0]).error).toEqual({
      code: 'INVALID_ARGUMENTS_JSON',
      message: 'arguments are not valid JSON: not json at all',
    })
    // Tool error result, not a turn failure: the call resolves normally and the
    // model receives the error text as its tool_result.
    expect(outcome.result).toEqual({
      ok: false,
      error: { code: 'INVALID_ARGUMENTS_JSON', message: 'arguments are not valid JSON: not json at all' },
    })
    expect(outcome.toolResult.isError).toBe(true)
    expect(outcome.toolResult.content).toEqual([
      { type: 'text', text: 'INVALID_ARGUMENTS_JSON: arguments are not valid JSON: not json at all' },
    ])
  })

  it('R17: the INVALID_ARGUMENTS_JSON preview truncates to the first 120 characters', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({ register: (r) => r.register(makePathTool(recorder)) })
    const longText = `x${'y'.repeat(300)}`
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: longText })

    const failed = payloadOf(outcome.events[0])
    const message = (failed.error as { message: string }).message
    expect(message).toBe(`arguments are not valid JSON: ${'x'.padEnd(120, 'y')}`)
    expect(message.length).toBe(`arguments are not valid JSON: `.length + 120)
  })

  it('R18: a numeric string coerces for an integer field ("30000" → 30000)', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({ register: (r) => r.register(makeRunCommandTool(recorder)) })
    const outcome = await h.run({
      callId: 'c1',
      tool: 'run-command',
      argumentsText: '{"command":"sleep 1","timeoutMs":"30000"}',
    })

    expect(recorder.inputs).toEqual([{ command: 'sleep 1', timeoutMs: 30000 }])
    expect(outcome.result).toEqual({
      ok: true,
      output: { command: 'sleep 1', timeoutMs: 30000 },
    })
  })

  it('R18: "true" coerces for a boolean field', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({
      register: (r) =>
        r.register(
          makeStrictTool(
            {
              name: 'edit-file',
              schema: z.strictObject({
                path: z.string(),
                oldText: z.string(),
                newText: z.string(),
                replaceAll: z.boolean().default(false),
              }),
            },
            recorder,
          ),
        ),
    })
    const outcome = await h.run({
      callId: 'c1',
      tool: 'edit-file',
      argumentsText: '{"path":"a.ts","oldText":"x","newText":"y","replaceAll":"true"}',
    })

    expect(recorder.inputs).toEqual([{ path: 'a.ts', oldText: 'x', newText: 'y', replaceAll: true }])
    expect(outcome.result).toEqual({ ok: true, output: recorder.inputs[0] })
  })

  it('R18: a string value for a string field stays a string ("123" is a path)', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({ register: (r) => r.register(makePathTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"123"}' })

    expect(recorder.inputs).toEqual([{ path: '123' }])
    expect(outcome.result).toEqual({ ok: true, output: { path: '123' } })
  })

  it('R18: a JSON-string value for an array field is parsed into the array', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({
      register: (r) =>
        r.register(
          makeStrictTool(
            { name: 'todo', schema: z.strictObject({ items: z.array(z.string()) }) },
            recorder,
          ),
        ),
    })
    const outcome = await h.run({
      callId: 'c1',
      tool: 'todo',
      argumentsText: '{"items":"[\\"a\\",\\"b\\"]"}',
    })

    expect(recorder.inputs).toEqual([{ items: ['a', 'b'] }])
    expect(outcome.result).toEqual({ ok: true, output: { items: ['a', 'b'] } })
  })

  it('R18: null for a defaulted field is removed; null for a required field stays INVALID_INPUT', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const listDir = makeListDirTool(recorder)
    const pathRecorder: InputRecorder = { inputs: [] }
    const pathTool = makePathTool(pathRecorder)
    const h = makeHarness({ register: (r) => { r.register(listDir); r.register(pathTool) } })

    const removed = await h.run({ callId: 'c1', tool: 'list-dir', argumentsText: '{"dir":null}' })
    expect(recorder.inputs).toEqual([{ dir: '.', depth: 1 }])
    expect(removed.events[removed.events.length - 1]?.type).toBe('tool.call.completed')

    const kept = await h.run({ callId: 'c2', tool: 'read-file', argumentsText: '{"path":null}' })
    expect(pathRecorder.inputs).toEqual([])
    expect(kept.events).toHaveLength(1)
    expect(payloadOf(kept.events[0]).error).toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('R19: an aliased unknown key is renamed (case-insensitively) and a present target wins', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({
      register: (r) => r.register(makeListDirTool(recorder, { path: 'dir', directory: 'dir', dir_path: 'dir' })),
    })

    const renamed = await h.run({ callId: 'c1', tool: 'list-dir', argumentsText: '{"path":"src"}' })
    expect(recorder.inputs).toEqual([{ dir: 'src', depth: 1 }])
    // The created frame carries the normalized (renamed) input.
    expect(payloadOf(renamed.events[0]).input).toEqual({ dir: 'src', depth: 1 })

    const cased = await h.run({ callId: 'c2', tool: 'list-dir', argumentsText: '{"Directory":"src"}' })
    expect(recorder.inputs[1]).toEqual({ dir: 'src', depth: 1 })

    const dropped = await h.run({ callId: 'c3', tool: 'list-dir', argumentsText: '{"dir":"a","path":"b"}' })
    expect(recorder.inputs[2]).toEqual({ dir: 'a', depth: 1 })
    expect(dropped.events[dropped.events.length - 1]?.type).toBe('tool.call.completed')
  })

  it('R20: a schema failure lists every issue, not just the first', async () => {
    const recorder: InputRecorder = { inputs: [] }
    const h = makeHarness({ register: (r) => r.register(makePathTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":42,"extra":1}' })

    expect(recorder.inputs).toEqual([])
    expect(outcome.events).toHaveLength(1)
    const error = payloadOf(outcome.events[0]).error as { code: string; message: string }
    expect(error.code).toBe('INVALID_INPUT')
    // Every issue appears, joined with "; " — the bad type, the missing-field
    // issue for the strict schema, and the unrecognized key.
    expect(error.message).toBe(
      'invalid input: path: Invalid input: expected string, received number; ' +
        'input: Unrecognized key: "extra"',
    )
  })
})
