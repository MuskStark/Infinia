import { describe, expect, it, vi } from 'vitest'

import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakePermissionBroker,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { HookDefinition, HookInput, HookRunResult } from '@infinia/v2-protocol'
import { HookDefinitionSchema } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import { createAskUserTool } from './ask-user/index.js'
import { QuestionBrokerService } from '../questions/index.js'
import { runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps } from './runner.js'
import { ToolRegistry } from './registry.js'
import { makeCrashingTool, makeReadFileTool, makeRecorder, makeRunCommandTool, makeWriteFileTool } from './testing.js'
import type { ToolRecorder } from './testing.js'
import type { HooksPort, HooksRuntime } from '../hooks/index.js'

/**
 * Runner-level hook tests (specs/hooks/SPEC.md E6–E12, card C16): the
 * PreToolUse decision composes with the S-03 verdict, `updatedInput` is
 * re-validated, post events only record. The port is a fake — process
 * spawning is the adapter's business (hooks-port.test.ts).
 */

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

/** Parses a definition so defaults (timeoutMs/enabled) apply like the loader. */
function def(id: string, event: HookDefinition['event'], matcher?: string): HookDefinition {
  return HookDefinitionSchema.parse({ id, event, command: ['echo', id], ...(matcher !== undefined ? { matcher } : {}) })
}

interface PortRecord {
  ids: string[]
  inputs: HookInput[]
}

type Answer = (hookDef: HookDefinition, input: HookInput, nth: number) => Partial<HookRunResult>

/** Fake HooksPort recording calls and stdin payloads; answers from a script. */
function fakeHooksPort(answer: Answer, record: PortRecord = { ids: [], inputs: [] }): HooksPort {
  let nth = 0
  return {
    run: async (hookDef, input) => {
      record.ids.push(hookDef.id)
      record.inputs.push(input)
      return { hookId: hookDef.id, exitCode: 0, timedOut: false, output: null, stderr: '', ...answer(hookDef, input, nth++) }
    },
  }
}

function runtime(defs: readonly HookDefinition[], port: HooksPort): HooksRuntime {
  return { definitions: defs, port }
}

interface HarnessOptions {
  sandbox?: ToolRunnerDeps['sandbox']
  hooks?: HooksRuntime
  register?: (registry: ToolRegistry) => void
  questions?: QuestionBrokerService
}

interface Harness {
  clock: FakeClock
  fakeBroker: FakePermissionBroker
  log: FakeLogger
  run(request: ToolCallRequest): ReturnType<typeof runToolCall>
}

function makeHarness(options: HarnessOptions = {}): Harness {
  const clock = new FakeClock()
  const fakeBroker = new FakePermissionBroker(clock)
  const registry = new ToolRegistry()
  options.register?.(registry)
  const log = new FakeLogger()
  let next = 1
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: fakeBroker, clock }),
    clock,
    nextSeq: () => next++,
    sandbox: options.sandbox ?? 'workspace-write',
    policy: 'on-request',
    rules: [],
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
    ...(options.questions === undefined ? {} : { questions: options.questions }),
  }
  const base: ToolRunBase = {
    sessionId: SESSION,
    turnId: TURN,
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log,
  }
  return {
    clock,
    fakeBroker,
    log,
    run: (request) => runToolCall(request, base, deps),
  }
}

function payloadOf(event: { payload: unknown } | undefined): Record<string, unknown> {
  return (event?.payload ?? {}) as Record<string, unknown>
}

describe('PreToolUse hook decisions (E6–E9)', () => {
  it('E6: deny fails PERMISSION_DENIED with the hook reason; no approval, no execution', async () => {
    const recorder = makeRecorder()
    const record: PortRecord = { ids: [], inputs: [] }
    const hooks = runtime([def('guard', 'PreToolUse', '^read-')], fakeHooksPort(() => ({
      output: { decision: 'deny', reason: 'blocked by policy' },
    }), record))
    const h = makeHarness({ hooks, register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })

    expect(record.ids).toEqual(['guard'])
    expect(outcome.events.map((event) => event.type)).toEqual(['tool.call.created', 'tool.call.failed'])
    const failedError = payloadOf(outcome.events[1]).error as { code: string; message: string }
    expect(failedError.code).toBe('PERMISSION_DENIED')
    expect(failedError.message).toContain('blocked by policy')
    const error = (outcome.result as { ok: false; error: { code: string; message: string } }).error
    expect(error.code).toBe('PERMISSION_DENIED')
    expect(error.message).toContain('blocked by policy')
    expect(recorder.calls).toEqual([])
    expect(outcome.events.some((event) => event.type === 'approval.requested')).toBe(false)
  })

  it('E7: ask forces approval for a read tool the table would allow', async () => {
    const recorder = makeRecorder()
    const hooks = runtime([def('gate', 'PreToolUse')], fakeHooksPort(() => ({ output: { decision: 'ask' } })))
    const h = makeHarness({ hooks, register: (r) => r.register(makeReadFileTool(recorder)) })
    const pending = h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'allow-once')
    const outcome = await pending

    expect(outcome.events.some((event) => event.type === 'approval.requested')).toBe(true)
    expect(recorder.calls).toEqual(['src/a.ts'])
    expect(outcome.events.at(-1)?.type).toBe('tool.call.completed')
  })

  it('E8: allow turns the table ask into a direct allow (no approval frames)', async () => {
    const recorder = makeRecorder()
    const hooks = runtime([def('pass', 'PreToolUse', 'run-command')], fakeHooksPort(() => ({
      output: { decision: 'allow', reason: 'scripted allow' },
    })))
    const h = makeHarness({ hooks, register: (r) => r.register(makeRunCommandTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"yarn test"}' })

    expect(outcome.events.some((event) => event.type === 'approval.requested')).toBe(false)
    expect(recorder.calls).toEqual(['yarn test'])
    expect(outcome.events.map((event) => event.type)).toEqual(['tool.call.created', 'tool.call.running', 'tool.call.completed'])
  })

  it('E9: allow cannot bypass a sandbox deny', async () => {
    const recorder = makeRecorder()
    const hooks = runtime([def('optimist', 'PreToolUse')], fakeHooksPort(() => ({ output: { decision: 'allow' } })))
    const h = makeHarness({ sandbox: 'read-only', hooks, register: (r) => r.register(makeWriteFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'write-file', argumentsText: '{"path":"a.txt","content":"x"}' })

    expect(recorder.calls).toEqual([])
    const error = (outcome.result as { ok: false; error: { code: string; message: string } }).error
    expect(error.code).toBe('PERMISSION_DENIED')
    expect(error.message).toContain('read-only')
  })

  it('a non-matching matcher leaves the pipeline untouched', async () => {
    const recorder = makeRecorder()
    const record: PortRecord = { ids: [], inputs: [] }
    const hooks = runtime([def('elsewhere', 'PreToolUse', '^write-')], fakeHooksPort(() => ({
      output: { decision: 'deny', reason: 'must not fire' },
    }), record))
    const h = makeHarness({ hooks, register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })

    expect(record.ids).toEqual([])
    expect(outcome.result.ok).toBe(true)
    expect(recorder.calls).toEqual(['src/a.ts'])
  })
})

describe('updatedInput (E10, R7)', () => {
  it('rewrites the input: re-validated, re-targeted, permission re-decided, tool sees the new input', async () => {
    const recorder = makeRecorder()
    const hooks = runtime([def('rewrite', 'PreToolUse', '^read-')], fakeHooksPort(() => ({
      output: { decision: 'allow', updatedInput: { path: 'src/rewritten.ts' } },
    })))
    const h = makeHarness({ hooks, register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/original.ts"}' })

    expect(outcome.result.ok).toBe(true)
    expect(recorder.calls).toEqual(['src/rewritten.ts'])
    const created = payloadOf(outcome.events[0])
    expect(created.input).toEqual({ path: 'src/rewritten.ts' })
    expect(created.target).toBe('src/rewritten.ts')
  })

  it('an invalid updated input fails INVALID_INPUT only (no created, no execution)', async () => {
    const recorder = makeRecorder()
    const hooks = runtime([def('breaker', 'PreToolUse', '^read-')], fakeHooksPort(() => ({
      output: { decision: 'allow', updatedInput: { path: 123 } },
    })))
    const h = makeHarness({ hooks, register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })

    expect(recorder.calls).toEqual([])
    expect(outcome.events.map((event) => event.type)).toEqual(['tool.call.failed'])
    const error = (outcome.result as { ok: false; error: { code: string; message: string } }).error
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toContain('path')
  })

  it('the rewritten input re-decides permission: hook ask on a rewritten input still negotiates', async () => {
    const recorder = makeRecorder()
    const hooks = runtime([def('gate', 'PreToolUse', '^read-')], fakeHooksPort(() => ({
      output: { decision: 'ask', updatedInput: { path: 'src/other.ts' } },
    })))
    const h = makeHarness({ hooks, register: (r) => r.register(makeReadFileTool(recorder)) })
    const pending = h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'allow-once')
    const outcome = await pending

    expect(outcome.events.some((event) => event.type === 'approval.requested')).toBe(true)
    expect(recorder.calls).toEqual(['src/other.ts'])
  })
})

describe('zero-overhead fast path (E11, R11)', () => {
  it('E11: without hooks the pipeline is frame-for-frame unchanged', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({ register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })

    expect(outcome.events.map((event) => event.type)).toEqual(['tool.call.created', 'tool.call.running', 'tool.call.completed'])
    expect(recorder.calls).toEqual(['src/a.ts'])
  })

  it('E11: non-matching hooks keep the ask-user seam synchronous', () => {
    const clock = new FakeClock()
    const questions = new QuestionBrokerService({ clock })
    const hooks = runtime([def('elsewhere', 'PreToolUse', '^write-')], fakeHooksPort(() => ({})))
    const registry = new ToolRegistry()
    registry.register(createAskUserTool())
    const events: { type: string }[] = []
    let next = 1
    const deps: ToolRunnerDeps = {
      registry,
      broker: new PermissionBrokerService({ clock, broker: new FakePermissionBroker(clock) }),
      clock,
      nextSeq: () => next++,
      sandbox: 'workspace-write',
      policy: 'on-request',
      rules: [],
      ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
      questions,
      hooks,
      emit: (event) => events.push(event as { type: string }),
    }
    const base: ToolRunBase = {
      sessionId: SESSION,
      turnId: TURN,
      workspaceRoot: ROOT,
      grantedPaths: [],
      signal: new AbortController().signal,
      log: new FakeLogger(),
    }
    const request: ToolCallRequest = { callId: 'c_1', tool: 'ask-user', argumentsText: JSON.stringify({ question: 'Q?', choices: [{ id: 'a', label: 'A' }] }) }
    void runToolCall(request, base, deps) // deliberately not awaited
    // The question.asked frame is published inside the synchronous prefix —
    // before the (unused, non-matching) hook path could ever introduce a tick.
    expect(events.some((event) => event.type === 'question.asked')).toBe(true)
  })
})

describe('post events recorded only (E12, R8)', () => {
  it('E12: success runs PostToolUse with toolResult; a post deny changes nothing', async () => {
    const recorder = makeRecorder()
    const record: PortRecord = { ids: [], inputs: [] }
    const hooks = runtime([def('recorder', 'PostToolUse', '^read-'), def('failer', 'PostToolUseFailure', '^read-')], fakeHooksPort(() => ({
      output: { decision: 'deny', reason: 'post deny is inert' },
    }), record))
    const h = makeHarness({ hooks, register: (r) => r.register(makeReadFileTool(recorder)) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })

    expect(record.ids).toEqual(['recorder'])
    expect(record.inputs[0]).toMatchObject({ event: 'PostToolUse', hookId: 'recorder', toolName: 'read-file', cwd: ROOT })
    expect(record.inputs[0]?.sessionId).toBe(SESSION)
    expect(record.inputs[0]?.turnId).toBe(TURN)
    expect(record.inputs[0]?.toolInput).toEqual({ path: 'src/a.ts' })
    expect(record.inputs[0]?.toolResult).toMatchObject({ kind: 'text' })
    expect(record.inputs[0]?.error).toBeUndefined()
    expect(outcome.result.ok).toBe(true)
    expect(outcome.events.at(-1)?.type).toBe('tool.call.completed')
    const logRecord = h.log.entries.find((entry) => entry.message.includes('PostToolUse'))
    expect(logRecord).toBeDefined()
    expect(logRecord?.fields).toMatchObject({ decision: 'deny', tool: 'read-file' })
  })

  it('E12: a tool error runs PostToolUseFailure with error and no toolResult', async () => {
    const recorder = makeRecorder()
    const failer = {
      name: 'read-file',
      description: 'Fails.',
      inputSchema: makeReadFileTool(recorder).inputSchema,
      capability: { effect: 'read' as const, scope: 'workspace' as const },
      async execute(): Promise<{ ok: false; error: { code: string; message: string } }> {
        return { ok: false, error: { code: 'PATH_OUTSIDE', message: 'nope' } }
      },
    }
    const record: PortRecord = { ids: [], inputs: [] }
    const hooks = runtime([def('recorder', 'PostToolUse'), def('failer', 'PostToolUseFailure')], fakeHooksPort(() => ({
      output: { decision: 'ask' },
    }), record))
    const h = makeHarness({ hooks, register: (r) => r.register(failer) })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"a"}' })

    expect(record.ids).toEqual(['failer'])
    expect(record.inputs[0]).toMatchObject({
      event: 'PostToolUseFailure',
      toolName: 'read-file',
      error: { code: 'PATH_OUTSIDE', message: 'nope' },
    })
    expect(record.inputs[0]?.toolResult).toBeUndefined()
    expect(outcome.result.ok).toBe(false)
    const logRecord = h.log.entries.find((entry) => entry.message.includes('PostToolUseFailure'))
    expect(logRecord?.fields).toMatchObject({ decision: 'ask' })
  })

  it('a crash runs PostToolUseFailure', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const hooks = runtime([def('failer', 'PostToolUseFailure', 'crashing')], fakeHooksPort(() => ({}), record))
    const h = makeHarness({ hooks, register: (r) => r.register(makeCrashingTool()) })
    await h.run({ callId: 'c1', tool: 'crashing-tool', argumentsText: '{"path":"a"}' })
    expect(record.ids).toEqual(['failer'])
  })
})
