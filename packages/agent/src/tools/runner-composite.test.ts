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
import type { ApprovalPolicy, Event, Logger } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import type { Sandbox, UserRule } from '../permission/index.js'
import { createRunCommandTool } from './system/run-command/index.js'
import { runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from './runner.js'
import { ToolRegistry } from './registry.js'

/**
 * S-03 R9〔2026-12-13 补 · 代码审查〕at the runner: the real run-command tool
 * declares its decision key a command string, so a composite command with no
 * whole-string rule is judged per subcommand (rules first, then the table),
 * strictest verdict winning — the same flow `evaluateCommand` specifies.
 */

interface Harness {
  exec: FakeExecPort
  fakeBroker: FakePermissionBroker
  run(request: ToolCallRequest): Promise<ToolRunOutcome>
}

function makeHarness(options: { rules?: UserRule[]; policy?: ApprovalPolicy; sandbox?: Sandbox } = {}): Harness {
  const clock = new FakeClock()
  const fakeBroker = new FakePermissionBroker(clock)
  const exec = new FakeExecPort()
  const registry = new ToolRegistry()
  registry.register(createRunCommandTool())
  let next = 1
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: fakeBroker, clock }),
    clock,
    nextSeq: () => next++,
    sandbox: options.sandbox ?? 'workspace-write',
    policy: options.policy ?? 'on-request',
    rules: options.rules ?? [],
    ports: { fs: new FakeFsPort(), exec, http: new FakeHttpPort(), store: new FakeStorePort() },
  }
  const base: ToolRunBase = {
    sessionId: 's_1',
    turnId: 't_1',
    workspaceRoot: '/tmp/ws',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger() as Logger,
  }
  return { exec, fakeBroker, run: (request) => runToolCall(request, base, deps) }
}

const call = (command: string): ToolCallRequest => ({
  callId: 'c1',
  tool: 'run-command',
  argumentsText: JSON.stringify({ command }),
})

const payloadOf = (event: Event | undefined): Record<string, unknown> =>
  (event?.payload ?? {}) as Record<string, unknown>

describe('composite command decision at the runner (S-03 R9)', () => {
  it('R9: a deny rule on one subcommand denies the whole command without asking', async () => {
    const h = makeHarness({ rules: [{ tool: 'run-command', match: 'rm -rf build', decision: 'deny' }] })
    const outcome = await h.run(call('ls && rm -rf build'))
    expect(outcome.events.map((event) => event.type)).toEqual(['tool.call.created', 'tool.call.failed'])
    expect(payloadOf(outcome.events[1]).error).toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(0)
    expect(h.exec.calls).toHaveLength(0)
  })

  it('R9: an ask on any subcommand keeps the approval — subcommand allow rules never loosen it', async () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'ls', decision: 'allow' }]
    const h = makeHarness({ rules })
    const pending = h.run(call('ls && rm -rf build'))
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'deny')
    const outcome = await pending
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'approval.requested',
      'approval.resolved',
      'tool.call.failed',
    ])
    expect(h.exec.calls).toHaveLength(0)
  })

  it('R9: allow rules on every subcommand allow the compound (policy never no longer denies it)', async () => {
    const rules: UserRule[] = [
      { tool: 'run-command', match: 'npm test', decision: 'allow' },
      { tool: 'run-command', match: 'make build', decision: 'allow' },
    ]
    const h = makeHarness({ rules, policy: 'never' })
    h.exec.enqueue({ stdout: 'ok', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    const outcome = await h.run(call('npm test && make build'))
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.completed',
    ])
    expect(h.exec.calls).toHaveLength(1)
  })

  it('R9 step 1: a whole-string rule still wins before any split', async () => {
    const rules: UserRule[] = [
      { tool: 'run-command', match: 'git status', decision: 'deny' },
      { tool: 'run-command', match: 'git status && git log', decision: 'allow' },
    ]
    const h = makeHarness({ rules, policy: 'never' })
    h.exec.enqueue({ stdout: 'ok', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    const outcome = await h.run(call('git status && git log'))
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.completed',
    ])
  })
})
