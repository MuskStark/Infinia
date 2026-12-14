import { describe, expect, it } from 'vitest'

import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakePermissionBroker,
  FakeStorePort,
  HookDefinitionSchema,
} from '@infinia/v2-protocol'
import type { HookDefinition, HookInput, HookRunResult } from '@infinia/v2-protocol'

import { PermissionBrokerService, PLAN_MODE_DENIED_MESSAGE } from '../../permission/index.js'
import { runToolCall } from '../runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from '../runner.js'
import { ToolRegistry } from '../registry.js'
import { makeReadFileTool, makeRecorder, makeWriteFileTool } from '../testing.js'
import type { HooksPort, HooksRuntime } from '../../hooks/index.js'
import type { SessionMode } from '@infinia/v2-protocol'

/**
 * Plan gate at the runner decision step (S-03 R23, turn/SPEC.md E58; card
 * plan-mode B.2): the deny verdict and its fixed message come out of the
 * single decision path every call passes (`decidePermission` → `evaluate`),
 * regardless of sandbox level, user rules or PreToolUse hook allows. Read
 * calls run as usual and default mode is untouched.
 */

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

function def(id: string, event: HookDefinition['event'], matcher?: string): HookDefinition {
  return HookDefinitionSchema.parse({ id, event, command: ['echo', id], ...(matcher !== undefined ? { matcher } : {}) })
}

function fakeHooksPort(answer: (hookDef: HookDefinition, input: HookInput) => Partial<HookRunResult>): HooksPort {
  return {
    run: async (hookDef, input) => ({
      hookId: hookDef.id,
      exitCode: 0,
      timedOut: false,
      output: null,
      stderr: '',
      ...answer(hookDef, input),
    }),
  }
}

interface HarnessOptions {
  sandbox?: ToolRunnerDeps['sandbox']
  mode?: SessionMode
  rules?: ToolRunnerDeps['rules']
  hooks?: HooksRuntime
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
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: new FakePermissionBroker(clock), clock }),
    clock,
    nextSeq: () => next++,
    sandbox: options.sandbox ?? 'workspace-write',
    policy: 'on-request',
    rules: options.rules ?? [],
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
    ...(options.mode === undefined ? {} : { mode: options.mode }),
  }
  const base: ToolRunBase = {
    sessionId: SESSION,
    turnId: TURN,
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
  }
  return { run: (request) => runToolCall(request, base, deps) }
}

describe('plan gate in the runner decision step (S-03 R23)', () => {
  it('E58: a write call is denied with the plan message under full-access', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({
      sandbox: 'full-access',
      mode: 'plan',
      register: (r) => r.register(makeWriteFileTool(recorder)),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'write-file', argumentsText: '{"path":"a.txt","content":"hi"}' })

    expect(outcome.result).toEqual({
      ok: false,
      error: { code: 'PERMISSION_DENIED', message: PLAN_MODE_DENIED_MESSAGE },
    })
    expect(outcome.events.map((event) => event.type)).toEqual(['tool.call.created', 'tool.call.failed'])
    expect(outcome.events[1]?.type === 'tool.call.failed' && outcome.events[1].payload.effect).toBe('write')
    expect(recorder.calls).toEqual([])
  })

  it('E22: an allow rule cannot loosen the gate', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({
      sandbox: 'workspace-write',
      mode: 'plan',
      rules: [{ tool: 'write-file', decision: 'allow' }],
      register: (r) => r.register(makeWriteFileTool(recorder)),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'write-file', argumentsText: '{"path":"a.txt","content":"hi"}' })
    expect(outcome.result.ok).toBe(false)
    expect(outcome.result.ok || outcome.result.error.message).toBe(PLAN_MODE_DENIED_MESSAGE)
    expect(recorder.calls).toEqual([])
  })

  it('E21: a PreToolUse hook allow cannot bypass the gate', async () => {
    const recorder = makeRecorder()
    const hooks: HooksRuntime = {
      definitions: [def('optimist', 'PreToolUse')],
      port: fakeHooksPort(() => ({ output: { decision: 'allow' } })),
    }
    const h = makeHarness({
      sandbox: 'full-access',
      mode: 'plan',
      hooks,
      register: (r) => r.register(makeWriteFileTool(recorder)),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'write-file', argumentsText: '{"path":"a.txt","content":"hi"}' })
    expect(outcome.result.ok).toBe(false)
    expect(outcome.result.ok || outcome.result.error.message).toBe(PLAN_MODE_DENIED_MESSAGE)
    expect(recorder.calls).toEqual([])
  })

  it('E23: a read call runs as usual in plan mode', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({
      sandbox: 'read-only',
      mode: 'plan',
      register: (r) => r.register(makeReadFileTool(recorder)),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"src/a.ts"}' })
    expect(outcome.result.ok).toBe(true)
    expect(recorder.calls).toEqual(['src/a.ts'])
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.completed',
    ])
  })

  it('R23: default mode (no deps.mode) keeps the table verdict for writes', async () => {
    const recorder = makeRecorder()
    const h = makeHarness({
      sandbox: 'workspace-write',
      register: (r) => r.register(makeWriteFileTool(recorder)),
    })
    const outcome = await h.run({ callId: 'c1', tool: 'write-file', argumentsText: '{"path":"a.txt","content":"hi"}' })
    expect(outcome.result.ok).toBe(true)
    expect(recorder.calls).toEqual(['a.txt'])
  })
})
