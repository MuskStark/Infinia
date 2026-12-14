import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakePermissionBroker, FakeStorePort } from '@infinia/v2-protocol'
import type { Clock, ClockTimer, Event } from '@infinia/v2-protocol'

import { z } from 'zod'

import { PermissionBrokerService } from '../permission/index.js'
import { runToolCall } from './runner.js'
import type { ToolRunBase, ToolRunnerDeps } from './runner.js'
import type { Tool, ToolResult } from './types.js'
import { ToolRegistry } from './registry.js'

/**
 * Per-call timeout from the tool contract (specs/tools/SPEC.md R23〔2026-12-04
 * 补〕, E27): a tool declaring `timeoutMs` gets its call signal aborted after
 * that many milliseconds and the runner closes the call with `TOOL_TIMEOUT`;
 * the turn continues. Real timers, short — the fake tool never resolves.
 */

/** Real-timer Clock so the 50 ms arm is actually exercised. */
const realClock: Clock = {
  now: () => Date.now(),
  setTimeout(handler: () => void, ms: number): ClockTimer {
    const timer = setTimeout(handler, ms)
    return { cancel: () => clearTimeout(timer) }
  },
  clearTimeout(timer: ClockTimer): void {
    timer.cancel()
  },
}

/** A tool that declares timeoutMs: 50 and never settles. */
function makeNeverEndingTool(): Tool<{ path: string }> {
  return {
    name: 'never-tool',
    description: 'Never returns.',
    inputSchema: z.object({ path: z.string() }),
    capability: { effect: 'read', scope: 'workspace' },
    timeoutMs: 50,
    execute(): Promise<ToolResult> {
      return new Promise<ToolResult>(() => {})
    },
  }
}

describe('runToolCall per-call timeout (R23)', () => {
  it('E27: closes a hung declared-timeout call with TOOL_TIMEOUT and continues', async () => {
    const clock = realClock
    const registry = new ToolRegistry()
    registry.register(makeNeverEndingTool())
    let next = 1
    const deps: ToolRunnerDeps = {
      registry,
      broker: new PermissionBrokerService({ broker: new FakePermissionBroker(clock), clock }),
      clock,
      nextSeq: () => next++,
      sandbox: 'workspace-write',
      policy: 'on-request',
      rules: [],
      ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    }
    const base: ToolRunBase = {
      sessionId: 's_1',
      turnId: 't_1',
      workspaceRoot: '/tmp/ws',
      grantedPaths: [],
      signal: new AbortController().signal,
      log: new FakeLogger(),
    }

    const started = Date.now()
    const outcome = await runToolCall({ callId: 'c1', tool: 'never-tool', argumentsText: '{"path":"a.ts"}' }, base, deps)
    const took = Date.now() - started

    expect(outcome.result).toEqual({
      ok: false,
      error: { code: 'TOOL_TIMEOUT', message: expect.stringContaining('never-tool') },
    })
    expect(outcome.result.ok === false && outcome.result.error.message).toContain('50')
    const failed = outcome.events.find((event: Event) => event.type === 'tool.call.failed')
    expect((failed?.payload as { error?: { code?: string } }).error?.code).toBe('TOOL_TIMEOUT')
    expect(took).toBeLessThan(2000)
  })
})
