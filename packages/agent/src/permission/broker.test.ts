import { describe, expect, it } from 'vitest'

import {
  FakeClock,
  FakeFsPort,
  FakeLogger,
  FakePermissionBroker,
} from '@infinia/v2-protocol'
import type { Event } from '@infinia/v2-protocol'

import { DEFAULT_APPROVAL_TIMEOUT_MS, PermissionBrokerService } from './broker.js'
import type { NegotiateCall, NegotiateContext } from './broker.js'
import { appendRule, loadRules, RULES_FILE_PATH } from './rules.js'
import { evaluate } from './service.js'

const EPOCH = Date.parse('2026-12-02T08:00:00.000Z')
const ROOT = '/tmp/ws'

/** Spec fixtures: session s_1, turn t_1, call c_1, approval a_1 (S-03 examples). */
function call(overrides?: Partial<NegotiateCall>): NegotiateCall {
  return {
    callId: 'c_1',
    tool: 'run-command',
    capability: { effect: 'execute', scope: 'workspace' },
    key: 'npm test',
    sandbox: 'workspace-write',
    command: 'npm test',
    ...overrides,
  }
}

function seqFrom(start: number): () => number {
  let current = start - 1
  return () => {
    current += 1
    return current
  }
}

function context(overrides?: Partial<NegotiateContext>): NegotiateContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    workspaceRoot: ROOT,
    nextSeq: seqFrom(5),
    ...overrides,
  }
}

interface Harness {
  clock: FakeClock
  fake: FakePermissionBroker
  logger: FakeLogger
  service: PermissionBrokerService
}

function harness(): Harness {
  const clock = new FakeClock(EPOCH)
  const fake = new FakePermissionBroker(clock)
  const logger = new FakeLogger()
  const service = new PermissionBrokerService({ clock, broker: fake, logger })
  return { clock, fake, logger, service }
}

function frame(seq: number, ts: string, type: Event['type'], payload: unknown): Event {
  return { seq, ts, sessionId: 's_1', turnId: 't_1', type, payload } as Event
}

const E15_REQUESTED = frame(5, '2026-12-02T08:00:03.000Z', 'approval.requested', {
  approvalId: 'a_1',
  callId: 'c_1',
  title: 'Run command',
  command: 'npm test',
  reason: 'execute/workspace requires approval under workspace-write',
  options: ['allow-once', 'allow-always', 'deny'],
})

/** The requested frame minted at fake-time zero (no clock advance in the test). */
const REQUESTED_AT_START = frame(5, '2026-12-02T08:00:00.000Z', 'approval.requested', {
  approvalId: 'a_1',
  callId: 'c_1',
  title: 'Run command',
  command: 'npm test',
  reason: 'execute/workspace requires approval under workspace-write',
  options: ['allow-once', 'allow-always', 'deny'],
})

describe('negotiate → user decision (S-03 E13)', () => {
  it('allow-always resolves by user, returns the rule object and the resolved frame', async () => {
    const { clock, fake, service } = harness()
    clock.advance(5000)
    const pending = service.negotiate(call(), context())
    expect(service.pendingApprovalIds()).toEqual(['a_1'])
    expect(fake.resolve('a_1', 'allow-always')).toBe(true)
    const result = await pending
    expect(result.resolution).toEqual({ decision: 'allow-always', by: 'user' })
    expect(result.rule).toEqual({ tool: 'run-command', match: 'npm test', decision: 'allow' })
    expect(result.events).toEqual([
      frame(5, '2026-12-02T08:00:05.000Z', 'approval.requested', {
        approvalId: 'a_1',
        callId: 'c_1',
        title: 'Run command',
        command: 'npm test',
        reason: 'execute/workspace requires approval under workspace-write',
        options: ['allow-once', 'allow-always', 'deny'],
      }),
      frame(6, '2026-12-02T08:00:05.000Z', 'approval.resolved', {
        approvalId: 'a_1',
        decision: 'allow-always',
        by: 'user',
      }),
    ])
    expect(service.pendingApprovalIds()).toEqual([])
  })

  it('allow-always lands in the rules file and the next evaluate allows (E13 full flow)', async () => {
    const { clock, fake, service } = harness()
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, RULES_FILE_PATH, JSON.stringify({ version: 1, rules: [] }))
    clock.advance(5000)
    const pending = service.negotiate(call(), context())
    fake.resolve('a_1', 'allow-always')
    const result = await pending
    if (result.rule === undefined) throw new Error('allow-always must produce a rule object')
    const rules = await appendRule(fs, ROOT, result.rule)
    expect(rules).toEqual([{ tool: 'run-command', match: 'npm test', decision: 'allow' }])
    await expect(loadRules(fs, ROOT)).resolves.toEqual(rules)
    expect(
      evaluate({
        tool: 'run-command',
        capability: { effect: 'execute', scope: 'workspace' },
        key: 'npm test',
        sandbox: 'workspace-write',
        policy: 'on-request',
        rules,
      }),
    ).toBe('allow')
  })

  it('allow-once resolves by user and clears the pending entry', async () => {
    const { fake, service } = harness()
    const pending = service.negotiate(call(), context())
    fake.resolve('a_1', 'allow-once')
    const result = await pending
    expect(result.resolution).toEqual({ decision: 'allow-once', by: 'user' })
    expect(result.rule).toBeUndefined()
    const resolved = result.events.find((event) => event.type === 'approval.resolved')
    expect(resolved?.type === 'approval.resolved' && resolved.payload).toEqual({
      approvalId: 'a_1',
      decision: 'allow-once',
      by: 'user',
    })
    expect(service.pendingApprovalIds()).toEqual([])
  })

  it('deny resolves by user (error path: tool will not execute)', async () => {
    const { fake, service } = harness()
    const pending = service.negotiate(call(), context())
    fake.resolve('a_1', 'deny')
    const result = await pending
    expect(result.resolution).toEqual({ decision: 'deny', by: 'user' })
    expect(result.rule).toBeUndefined()
  })
})

describe('negotiate → timeout (S-03 R16/E15)', () => {
  it('advancing the fake clock 120000 ms fails closed with deny/timeout', async () => {
    const { clock, fake, service } = harness()
    clock.advance(3000)
    const pending = service.negotiate(call(), context())
    clock.advance(DEFAULT_APPROVAL_TIMEOUT_MS)
    const result = await pending
    expect(result.resolution).toEqual({ decision: 'deny', by: 'timeout' })
    expect(result.events).toEqual([
      E15_REQUESTED,
      frame(6, '2026-12-02T08:02:03.000Z', 'approval.resolved', {
        approvalId: 'a_1',
        decision: 'deny',
        by: 'timeout',
      }),
    ])
    expect(service.pendingApprovalIds()).toEqual([])
    expect(fake.pendingApprovalIds()).toEqual([])
  })

  it('uses the default timeout of 120000 ms (R16)', async () => {
    expect(DEFAULT_APPROVAL_TIMEOUT_MS).toBe(120000)
  })
})

describe('turn cancellation (S-03 R17/E16)', () => {
  it('cancelTurn settles pending with deny/cancel and returns the resolved frame', async () => {
    const { fake, service } = harness()
    const pending = service.negotiate(call(), context())
    const cancelled = service.cancelTurn('t_1')
    expect(cancelled).toEqual([
      frame(6, '2026-12-02T08:00:00.000Z', 'approval.resolved', {
        approvalId: 'a_1',
        decision: 'deny',
        by: 'cancel',
      }),
    ])
    const result = await pending
    expect(result.resolution).toEqual({ decision: 'deny', by: 'cancel' })
    expect(service.pendingApprovalIds()).toEqual([])
    expect(fake.pendingApprovalIds()).toEqual([])
    expect(service.cancelTurn('t_1')).toEqual([])
    expect(service.cancelTurn('t_other')).toEqual([])
  })
})

describe('no broker connection (S-03 R18/E19)', () => {
  it('without an injected broker it fails closed immediately with a requested+resolved pair', async () => {
    const clock = new FakeClock(EPOCH)
    const logger = new FakeLogger()
    const service = new PermissionBrokerService({ clock, logger })
    const result = await service.negotiate(call(), context())
    expect(result.resolution).toEqual({ decision: 'deny', by: 'timeout' })
    expect(result.events).toEqual([
      REQUESTED_AT_START,
      frame(6, '2026-12-02T08:00:00.000Z', 'approval.resolved', {
        approvalId: 'a_1',
        decision: 'deny',
        by: 'timeout',
      }),
    ])
    expect(logger.entries.some((entry) => entry.level === 'warn')).toBe(true)
  })

  it('a broker port that resolves immediately (no SSE client) yields the same fail-closed pair', async () => {
    const { clock, fake, service } = harness()
    fake.enqueueAutoResolution({ decision: 'deny', by: 'timeout' })
    const result = await service.negotiate(call(), context())
    expect(result.resolution).toEqual({ decision: 'deny', by: 'timeout' })
    expect(result.events.map((event) => event.type)).toEqual([
      'approval.requested',
      'approval.resolved',
    ])
    expect(fake.requests).toHaveLength(1)
  })
})

describe('approval.requested payload (S-03 R14, E15)', () => {
  it('carries title, command, reason and the three options for a bound workspace', async () => {
    const { fake, service } = harness()
    const pending = service.negotiate(call(), context())
    fake.resolve('a_1', 'deny')
    const result = await pending
    expect(result.events[0]).toEqual(REQUESTED_AT_START)
  })

  it('narrows options to allow-once/deny when the workspace is not bound (R14)', async () => {
    const { fake, service } = harness()
    const pending = service.negotiate(call(), context({ workspaceRoot: null }))
    fake.resolve('a_1', 'allow-once')
    const result = await pending
    const requested = result.events[0]
    if (requested === undefined || requested.type !== 'approval.requested') {
      throw new Error('expected approval.requested as the first frame')
    }
    expect(requested.payload.options).toEqual(['allow-once', 'deny'])
  })

  it('emits approval.requested immediately, before the decision arrives (R18 frame order)', async () => {
    const { fake, service } = harness()
    const emitted: Event[] = []
    const pending = service.negotiate(call(), context({ emit: (event) => emitted.push(event) }))
    expect(emitted.map((event) => event.type)).toEqual(['approval.requested'])
    fake.resolve('a_1', 'allow-once')
    const result = await pending
    expect(emitted.map((event) => event.type)).toEqual([
      'approval.requested',
      'approval.resolved',
    ])
    expect(result.events).toEqual(emitted)
  })
})

describe('approval ids (S-03: a_ prefix, R15 pending table)', () => {
  it('mints monotonic a_-prefixed ids and tracks pending ones', async () => {
    const { fake, service } = harness()
    const first = service.negotiate(call(), context())
    expect(service.pendingApprovalIds()).toEqual(['a_1'])
    service.cancelTurn('t_1')
    await first
    const second = service.negotiate(call(), context())
    expect(service.pendingApprovalIds()).toEqual(['a_2'])
    fake.resolve('a_2', 'allow-once')
    const result = await second
    expect(result.resolution.decision).toBe('allow-once')
  })
})
