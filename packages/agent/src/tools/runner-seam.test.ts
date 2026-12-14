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
import type { ToolCallEvent, ToolCallRunContext } from '../turn/tool-runner.js'

import { PermissionBrokerService } from '../permission/index.js'
import { createToolCallRunner } from './runner.js'
import type { ToolRunnerDeps } from './runner.js'
import { ToolRegistry } from './registry.js'
import { makeAbortingTool, makeRecorder, makeRunCommandTool } from './testing.js'
import type { ToolRecorder } from './testing.js'

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

/** Deps/base wired to a fresh registry; the caller registers its fixtures. */
function makeSeam(sandbox: ToolRunnerDeps['sandbox'], signal: AbortSignal, register: (registry: ToolRegistry) => void): {
  fakeBroker: FakePermissionBroker
  run(
    call: { callId: string; name: string; arguments: Record<string, string> },
    onEvent: (event: ToolCallEvent) => void,
  ): Promise<{ result: { ok: boolean; error?: { code: string } }; content?: unknown[] }>
} {
  const clock = new FakeClock()
  const fakeBroker = new FakePermissionBroker(clock)
  const registry = new ToolRegistry()
  register(registry)
  let next = 1
  const runner = createToolCallRunner({
    deps: {
      registry,
      broker: new PermissionBrokerService({ broker: fakeBroker, clock }),
      clock,
      nextSeq: () => next++,
      sandbox,
      policy: 'on-request',
      rules: [],
      ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    },
    base: () => ({
      sessionId: SESSION,
      turnId: TURN,
      workspaceRoot: ROOT,
      grantedPaths: [],
      signal,
      log: new FakeLogger(),
    }),
  })
  return {
    fakeBroker,
    run: (call, onEvent) => {
      const context: ToolCallRunContext = { signal, emit: onEvent }
      return runner.run(call, context) as Promise<{
        result: { ok: boolean; error?: { code: string } }
        content?: unknown[]
      }>
    },
  }
}

describe('createToolCallRunner (R1.4 seam, plan R1.7 "接入")', () => {
  // E4 flow driven through the machine's seam: frames stream live through
  // context.emit (the machine keys awaiting-approval off approval.requested).
  it('E4 flow through the seam: frames stream live and the outcome backfills content', async () => {
    const recorder: ToolRecorder = makeRecorder()
    const controller = new AbortController()
    const seam = makeSeam('workspace-write', controller.signal, (r) => r.register(makeRunCommandTool(recorder)))
    const emitted: ToolCallEvent[] = []
    const pending = seam.run({ callId: 'c1', name: 'run-command', arguments: { command: 'yarn test' } }, (event) =>
      emitted.push(event),
    )
    await vi.waitFor(() => {
      // Live emission: the machine sees approval.requested while still pending.
      expect(emitted.some((event) => event.type === 'approval.requested')).toBe(true)
    })
    seam.fakeBroker.resolve(seam.fakeBroker.pendingApprovalIds()[0] ?? '', 'allow-once')
    const outcome = await pending

    expect(recorder.calls).toEqual(['yarn test'])
    expect(emitted.map((event) => event.type)).toEqual([
      'tool.call.created',
      'approval.requested',
      'approval.resolved',
      'tool.call.running',
      'tool.call.completed',
    ])
    expect(outcome.result.ok).toBe(true)
    expect(outcome.content?.[0]).toMatchObject({ type: 'text' })
  })

  // Seam contract: after the signal aborts, no terminal tool.call.* frame is
  // emitted; the settled outcome still carries the CANCELLED error (R11/R17).
  it('suppresses terminal frames after abort but settles the outcome CANCELLED', async () => {
    const recorder: ToolRecorder & { sawAbort: boolean } = { calls: [], sawAbort: false }
    const controller = new AbortController()
    const seam = makeSeam('full-access', controller.signal, (r) => r.register(makeAbortingTool(recorder)))
    const emitted: ToolCallEvent[] = []
    const pending = seam.run({ callId: 'c1', name: 'slow-tool', arguments: { path: 'a' } }, (event) =>
      emitted.push(event),
    )
    await vi.waitFor(() => expect(recorder.calls).toHaveLength(1))
    controller.abort()
    const outcome = await pending

    expect(emitted.map((event) => event.type)).toEqual(['tool.call.created', 'tool.call.running'])
    expect(outcome.result.ok).toBe(false)
    expect(outcome.result.error?.code).toBe('CANCELLED')
    expect(recorder.sawAbort).toBe(true)
  })
})
