import { describe, expect, it } from 'vitest'

import { FakeClock, FakeLogger, FakePermissionBroker } from '@infinia/v2-protocol'
import { HookDefinitionSchema } from '@infinia/v2-protocol'
import type { HookDefinition, HookInput, HookRunResult } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/broker.js'
import type { NegotiateCall, NegotiateContext } from '../permission/broker.js'
import type { HooksPort, HooksRuntime } from './port.js'

/**
 * PermissionRequest hook tests (specs/hooks/SPEC.md 第二阶段 R15, E21–E22,
 * card C28): the broker's auto-resolution before the user is ever consulted.
 * The inner broker is the protocol fake, so "resolved without the user" is
 * observable as zero `requestApproval` calls.
 */

const EPOCH = Date.parse('2026-12-02T08:00:00.000Z')
const ROOT = '/tmp/ws'

/** Parses a definition so defaults (timeoutMs/enabled) apply like the loader. */
function def(id: string, event: HookDefinition['event'], matcher?: string): HookDefinition {
  return HookDefinitionSchema.parse({ id, event, command: ['echo', id], ...(matcher !== undefined ? { matcher } : {}) })
}

interface PortRecord {
  ids: string[]
  inputs: HookInput[]
}

function scriptedPort(answers: Partial<HookRunResult>[], record: PortRecord = { ids: [], inputs: [] }): HooksPort {
  let nth = 0
  return {
    run: async (hookDef, input) => {
      record.ids.push(hookDef.id)
      record.inputs.push(input)
      const answer = answers[Math.min(nth, answers.length - 1)] ?? {}
      nth += 1
      return { hookId: hookDef.id, exitCode: 0, timedOut: false, output: null, stderr: '', ...answer }
    },
  }
}

function runtime(definitions: readonly HookDefinition[], port: HooksPort): HooksRuntime {
  return { definitions, port }
}

function call(overrides?: Partial<NegotiateCall>): NegotiateCall {
  return {
    callId: 'c_1',
    tool: 'run-command',
    capability: { effect: 'execute', scope: 'workspace' },
    key: 'npm test',
    sandbox: 'workspace-write',
    command: 'npm test',
    input: { command: 'npm test' },
    ...overrides,
  }
}

function context(): NegotiateContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    workspaceRoot: ROOT,
    nextSeq: (() => {
      let seq = 4
      return () => {
        seq += 1
        return seq
      }
    })(),
  }
}

function harness(hooks: HooksRuntime | undefined): {
  fake: FakePermissionBroker
  logger: FakeLogger
  service: PermissionBrokerService
} {
  const clock = new FakeClock(EPOCH)
  const fake = new FakePermissionBroker(clock)
  const logger = new FakeLogger()
  const service = new PermissionBrokerService({
    clock,
    broker: fake,
    logger,
    ...(hooks === undefined ? {} : { hooks }),
  })
  return { fake, logger, service }
}

describe('PermissionRequest hook (R15, E21–E22)', () => {
  it('E21: hook allow auto-resolves allow-once without consulting the broker (no user wait)', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = scriptedPort([{ output: { decision: 'allow' } }], record)
    const { fake, logger, service } = harness(runtime([def('h1', 'PermissionRequest', '^run-')], port))
    const result = await service.negotiate(call(), context())
    expect(fake.requests).toHaveLength(0)
    expect(fake.pendingApprovalIds()).toEqual([])
    // C34: the hook provenance rides the frame as by:"hook" (additive enum).
    expect(result.resolution).toEqual({ decision: 'allow-once', by: 'hook' })
    expect(result.rule).toBeUndefined()
    expect(result.events.map((event) => event.type)).toEqual(['approval.requested', 'approval.resolved'])
    const resolved = result.events[1]
    if (resolved?.type === 'approval.resolved') {
      expect(resolved.payload.by).toBe('hook')
    }
    // R15: the hook provenance leaves a debug record.
    expect(logger.entries.some((entry) => entry.message.includes('PermissionRequest'))).toBe(true)
    // R15 输入映射: stdin carries tool name + the negotiated input.
    expect(record.inputs[0]).toEqual({
      event: 'PermissionRequest',
      hookId: 'h1',
      sessionId: 's_1',
      turnId: 't_1',
      cwd: ROOT,
      toolName: 'run-command',
      toolInput: { command: 'npm test' },
    })
  })

  it('E22: hook deny auto-resolves deny and the suffix carries the reason', async () => {
    const port = scriptedPort([{ output: { decision: 'deny', reason: 'no installs' } }])
    const { fake, service } = harness(runtime([def('h1', 'PermissionRequest')], port))
    const result = await service.negotiate(call(), context())
    expect(fake.requests).toHaveLength(0)
    expect(result.resolution).toEqual({ decision: 'deny', by: 'hook' })
    expect(result.denySuffix).toBe(' (denied by PermissionRequest hook: no installs)')
    expect(result.events.map((event) => event.type)).toEqual(['approval.requested', 'approval.resolved'])
    const resolved = result.events[1]
    if (resolved?.type === 'approval.resolved') {
      expect(resolved.payload.by).toBe('hook')
    }
  })

  it('R15: ask, a failed hook, and no matching definition all fall through to the broker wait', async () => {
    for (const hooks of [
      runtime([def('h1', 'PermissionRequest')], scriptedPort([{ output: { decision: 'ask' } }])),
      runtime([def('h1', 'PermissionRequest')], scriptedPort([{ exitCode: 1, output: null, stderr: 'boom' }])),
      runtime([def('h1', 'PermissionRequest', '^write-')], scriptedPort([{ output: { decision: 'deny', reason: 'never' } }])),
    ]) {
      const { fake, service } = harness(hooks)
      const negotiation = service.negotiate(call(), context())
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(fake.requests).toHaveLength(1)
      expect(fake.pendingApprovalIds()).toEqual(['a_1'])
      fake.resolve('a_1', 'allow-once')
      const result = await negotiation
      expect(result.resolution).toEqual({ decision: 'allow-once', by: 'user' })
    }
  })

  it('R15: no hook runtime wired → the negotiation waits as today', async () => {
    const { fake, service } = harness(undefined)
    const negotiation = service.negotiate(call(), context())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.requests).toHaveLength(1)
    fake.resolve('a_1', 'deny')
    const result = await negotiation
    expect(result.resolution).toEqual({ decision: 'deny', by: 'user' })
  })
})
