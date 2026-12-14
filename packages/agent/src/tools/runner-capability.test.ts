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
import type { Event, Logger } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import { createRunCommandTool } from './system/run-command/index.js'
import { runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from './runner.js'
import { ToolRegistry } from './registry.js'

/**
 * Runner-level wiring of the dynamic capability (specs/tools/SPEC.md R21,
 * builtin.md run-command 节「动态能力」〔2026-12-04 补〕): the real run-command
 * tool under the workspace-write sandbox — a fully readonly compound command
 * must be judged `read` and auto-allowed, while any write subcommand keeps
 * `execute` and still goes through approval.
 */

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

function makeHarness(): {
  exec: FakeExecPort
  fakeBroker: FakePermissionBroker
  run(request: ToolCallRequest): Promise<ToolRunOutcome>
} {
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
    sandbox: 'workspace-write',
    policy: 'on-request',
    rules: [],
    ports: { fs: new FakeFsPort(), exec, http: new FakeHttpPort(), store: new FakeStorePort() },
  }
  const base: ToolRunBase = {
    sessionId: SESSION,
    turnId: TURN,
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger() as Logger,
  }
  return {
    exec,
    fakeBroker,
    run: (request) => runToolCall(request, base, deps),
  }
}

function payloadOf(event: Event | undefined): Record<string, unknown> {
  return (event?.payload ?? {}) as Record<string, unknown>
}

describe('runToolCall dynamic capability (SPEC.md R21 / E23)', () => {
  it('auto-allows a fully readonly compound command as read, without approval', async () => {
    const h = makeHarness()
    h.exec.enqueue({ stdout: 'ok', stderr: '', exitCode: 0, timedOut: false, truncated: false })
    h.exec.enqueue({ stdout: 'ok', stderr: '', exitCode: 0, timedOut: false, truncated: false })

    const first = await h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"ls -la && cat package.json"}' })
    const second = await h.run({ callId: 'c2', tool: 'run-command', argumentsText: '{"command":"cat a | grep b"}' })

    for (const outcome of [first, second]) {
      expect(outcome.events.map((event) => event.type)).toEqual([
        'tool.call.created',
        'tool.call.running',
        'tool.call.completed',
      ])
      expect(payloadOf(outcome.events[0]).effect).toBe('read')
      expect(outcome.events.some((event) => event.type === 'approval.requested')).toBe(false)
      expect(outcome.result.ok).toBe(true)
    }
    expect(h.exec.calls).toHaveLength(2)
  })

  it('keeps execute (approval) for a compound with a write subcommand; readonly ones stay read', async () => {
    const h = makeHarness()
    h.exec.enqueue({ stdout: 'ok', stderr: '', exitCode: 0, timedOut: false, truncated: false })

    // The boundary: a readonly command in the same sandbox still auto-allows…
    const readonly_ = await h.run({ callId: 'c1', tool: 'run-command', argumentsText: '{"command":"git status"}' })
    expect(readonly_.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.completed',
    ])
    expect(payloadOf(readonly_.events[0]).effect).toBe('read')

    // …while a write subcommand forces the approval path and a deny leaves the
    // command unexecuted.
    const pending = h.run({ callId: 'c2', tool: 'run-command', argumentsText: '{"command":"ls; rm -rf build"}' })
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'deny')
    const outcome = await pending

    expect(payloadOf(outcome.events[0]).effect).toBe('execute')
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'approval.requested',
      'approval.resolved',
      'tool.call.failed',
    ])
    expect(payloadOf(outcome.events[3]).error).toEqual({ code: 'PERMISSION_DENIED', message: expect.any(String) })
    // Only the readonly `git status` reached the exec port.
    expect(h.exec.calls).toHaveLength(1)
  })
})
