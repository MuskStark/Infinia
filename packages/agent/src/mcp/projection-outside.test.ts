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
import type { Logger, McpReadResourceResult } from '@infinia/v2-protocol'

import { callReachesOutside } from '../excel/paths.js'
import { PermissionBrokerService } from '../permission/index.js'
import { runToolCall } from '../tools/runner.js'
import type { ToolRunnerDeps, ToolRunBase } from '../tools/runner.js'
import { ToolRegistry } from '../tools/registry.js'
import { describeTool, projectMcpTools } from './projection.js'
import type { McpRuntimePort, McpToolListing } from './types.js'
/**
 * S-07 R11 〔2026-12-12 实施修订〕 (card R9.9, E34) and S-23 R37 / E32: a
 * builtin that declares `reachesOutside` projects a PER-CALL capability — a
 * call whose paths are absolute is judged `outside`, every other call keeps
 * the `workspace` scope. Driven through the real runner, the way the model
 * calls it.
 */

const LISTINGS: McpToolListing[] = [
  { name: 'analyze', description: 'Analyze', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'split', description: 'Split', inputSchema: { type: 'object' } },
  {
    name: 'browse',
    description: 'Browse',
    inputSchema: { type: 'object' },
    ui: { resourceUri: 'ui://excel/splitter', visibility: ['app'] },
  },
]

type Sandbox = ToolRunnerDeps['sandbox']

/** A recording runtime: answers every call, remembers which tool ran. */
function recordingRuntime(calls: string[] = []): McpRuntimePort {
  return {
    apply: async () => {},
    forget: async () => {},
    connect: async () => {},
    disconnect: async () => {},
    listTools: async () => [],
    status: async () => ({ state: 'connected' }),
    probe: async () => ({ ok: true }),
    onConnectionState: () => {},
    onToolsChanged: () => {},
    readResource: async (): Promise<McpReadResourceResult> => ({
      ok: false,
      error: { code: 'RESOURCE_NOT_FOUND', message: 'no resources' },
    }),
    callTool: async (_serverId, tool) => {
      calls.push(tool)
      return { ok: true, output: 'done' }
    },
  }
}

function harness(sandbox: Sandbox): {
  fakeBroker: FakePermissionBroker
  calls: string[]
  run(request: { callId: string; tool: string; argumentsText: string }): ReturnType<typeof runToolCall>
} {
  const clock = new FakeClock()
  const fakeBroker = new FakePermissionBroker(clock)
  const calls: string[] = []
  const registry = new ToolRegistry()
  for (const entry of projectMcpTools('excel', LISTINGS, recordingRuntime(calls), 'workspace', callReachesOutside)) {
    registry.register(entry.tool)
  }
  let next = 1
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: fakeBroker, clock }),
    clock,
    nextSeq: () => next++,
    sandbox,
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
    log: new FakeLogger() as Logger,
  }
  return { fakeBroker, calls, run: (request) => runToolCall(request, base, deps) }
}

const TYPES = (outcome: Awaited<ReturnType<typeof runToolCall>>): string[] => outcome.events.map((event) => event.type)
const payloadOf = (outcome: Awaited<ReturnType<typeof runToolCall>>, index: number): Record<string, unknown> =>
  (outcome.events[index]?.payload ?? {}) as Record<string, unknown>

describe('the per-call capability of a builtin that declares reachesOutside (R11 修订)', () => {
  it('projects capabilityOf; the static capability stays workspace', () => {
    const [analyze, split] = projectMcpTools('excel', LISTINGS, recordingRuntime(), 'workspace', callReachesOutside)
    expect(analyze?.tool.capability).toEqual({ effect: 'read', scope: 'workspace' })
    expect(split?.tool.capability).toEqual({ effect: 'execute', scope: 'workspace' })
    expect(analyze?.tool.capabilityOf?.({ path: 'orders.xlsx' })).toEqual({ effect: 'read', scope: 'workspace' })
    expect(analyze?.tool.capabilityOf?.({ path: '/data/orders.xlsx' })).toEqual({ effect: 'read', scope: 'outside' })
    expect(split?.tool.capabilityOf?.({ plan: { source: 'orders.xlsx' }, outputDir: 'out/' })).toEqual({
      effect: 'execute',
      scope: 'workspace',
    })
    expect(split?.tool.capabilityOf?.({ plan: { source: 'orders.xlsx' }, outputDir: '/data/out/' })).toEqual({
      effect: 'execute',
      scope: 'outside',
    })
  })

  it('leaves the app-only tool unprojected', () => {
    const projected = projectMcpTools('excel', LISTINGS, recordingRuntime(), 'workspace', callReachesOutside)
    expect(projected.map((entry) => entry.name)).toEqual(['mcp__excel__analyze', 'mcp__excel__split'])
  })

  it('carries no capabilityOf without the declaration', () => {
    for (const entry of projectMcpTools('excel', LISTINGS, recordingRuntime(), 'workspace')) {
      expect(entry.tool.capabilityOf).toBeUndefined()
      expect(entry.tool.capability.scope).toBe('workspace')
    }
  })

  it('never adds it to a user server, whatever hook is handed in', () => {
    const projected = projectMcpTools('m1', LISTINGS, recordingRuntime(), 'outside', callReachesOutside)
    for (const entry of projected) {
      expect(entry.tool.capabilityOf).toBeUndefined()
      expect(entry.tool.capability.scope).toBe('outside')
    }
  })

  it('describeTool exposes the same per-call capability for the App-forwarded route', () => {
    const declared = describeTool('excel', LISTINGS, 'split', 'workspace', callReachesOutside)
    expect(declared?.capability).toEqual({ effect: 'execute', scope: 'workspace' })
    expect(declared?.capabilityOfArgs?.({ plan: { source: 'orders.xlsx' } })).toEqual({ effect: 'execute', scope: 'workspace' })
    expect(declared?.capabilityOfArgs?.({ outputDir: '/data/out/' })).toEqual({ effect: 'execute', scope: 'outside' })
    expect(describeTool('excel', LISTINGS, 'split', 'workspace')?.capabilityOfArgs).toBeUndefined()
  })
})

describe('the model calling the builtin through the runner (S-23 E32)', () => {
  it('workspace-write: a relative path passes, an absolute path asks, and a denial leaves the tool uncalled', async () => {
    const h = harness('workspace-write')
    const inside = await h.run({ callId: 'c1', tool: 'mcp__excel__analyze', argumentsText: '{"path":"orders.xlsx"}' })
    expect(TYPES(inside)).toEqual(['tool.call.created', 'tool.call.running', 'tool.call.completed'])
    expect(payloadOf(inside, 0).effect).toBe('read')

    const pending = h.run({ callId: 'c2', tool: 'mcp__excel__analyze', argumentsText: '{"path":"/data/orders.xlsx"}' })
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'deny')
    const outcome = await pending
    expect(payloadOf(outcome, 0).effect).toBe('read')
    expect(TYPES(outcome)).toEqual([
      'tool.call.created',
      'approval.requested',
      'approval.resolved',
      'tool.call.failed',
    ])
    expect(payloadOf(outcome, 3).error).toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(h.calls).toEqual(['analyze'])
  })

  it('full-access: the outside read passes, an outside split still asks', async () => {
    const h = harness('full-access')
    const read = await h.run({ callId: 'c1', tool: 'mcp__excel__analyze', argumentsText: '{"path":"/data/orders.xlsx"}' })
    expect(TYPES(read)).toEqual(['tool.call.created', 'tool.call.running', 'tool.call.completed'])
    const inside = await h.run({
      callId: 'c2',
      tool: 'mcp__excel__split',
      argumentsText: '{"plan":{"source":"orders.xlsx"},"outputDir":"out/"}',
    })
    expect(TYPES(inside)).toEqual(['tool.call.created', 'tool.call.running', 'tool.call.completed'])

    const pending = h.run({
      callId: 'c3',
      tool: 'mcp__excel__split',
      argumentsText: '{"plan":{"source":"orders.xlsx"},"outputDir":"/data/out/"}',
    })
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'deny')
    const outcome = await pending
    expect(TYPES(outcome)).toEqual([
      'tool.call.created',
      'approval.requested',
      'approval.resolved',
      'tool.call.failed',
    ])
    expect(h.calls).toEqual(['analyze', 'split'])
  })

  it('read-only: the relative read passes and the absolute read asks', async () => {
    const h = harness('read-only')
    const inside = await h.run({ callId: 'c1', tool: 'mcp__excel__analyze', argumentsText: '{"path":"orders.xlsx"}' })
    expect(TYPES(inside)).toEqual(['tool.call.created', 'tool.call.running', 'tool.call.completed'])
    const pending = h.run({ callId: 'c2', tool: 'mcp__excel__analyze', argumentsText: '{"path":"/data/orders.xlsx"}' })
    await vi.waitFor(() => expect(h.fakeBroker.pendingApprovalIds()).toHaveLength(1))
    h.fakeBroker.resolve(h.fakeBroker.pendingApprovalIds()[0] ?? '', 'deny')
    expect(TYPES(await pending)).toContain('approval.requested')
    expect(h.calls).toEqual(['analyze'])
  })
})
