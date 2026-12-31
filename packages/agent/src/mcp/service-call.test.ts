import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import { ToolRegistry } from '../tools/index.js'
import type { SessionPermissionContext } from '../session/permission-context.js'
import { McpServerService } from './service.js'
import { FakeRuntime } from './testing.js'
import type { McpToolListing } from './types.js'

/**
 * S-07 R28 (〔2026-12-10 修订〕, card R6.4 §5): the App-forwarded `tools/call`
 * — the session permission verdict (E21), the ask → `app_<n>` approval round
 * trip (E22), the unknown/invisible-tool refusals (E23) and the unchanged
 * legacy shape without a session. The runtime fake lives in `testing.ts`.
 */

const TOOLS: McpToolListing[] = [
  {
    name: 'estimate',
    description: 'Estimate',
    inputSchema: { type: 'object' },
    annotations: { readOnlyHint: true },
  },
  { name: 'split', description: 'Split', inputSchema: { type: 'object' } },
  {
    name: 'secret',
    description: 'Secret',
    inputSchema: { type: 'object' },
    ui: { resourceUri: 'ui://x/s', visibility: ['model'] },
  },
  { name: 'panel', description: 'Panel', inputSchema: { type: 'object' }, ui: { resourceUri: 'ui://x/p', visibility: ['app'] } },
]

/** Default permission facts: execute/outside asks, read/outside asks (R3 table). */
const DEFAULT: SessionPermissionContext = {
  sandbox: 'workspace-write',
  policy: 'on-request',
  rules: [],
  mode: undefined,
}

interface SetupResult {
  service: McpServerService
  runtime: FakeRuntime
  serverId: string
  clock: FakeClock
  contexts: Map<string, SessionPermissionContext | null>
}

async function setup(
  options: {
    builtins?: Array<{ id: string; name: string }>
    /** 〔2026-12-11 修订 · 卡 R8.5〕the default facts of a `sessionId: null` call. */
    defaultPermission?: SessionPermissionContext
  } = {},
): Promise<SetupResult> {
  const runtime = new FakeRuntime()
  const clock = new FakeClock(0)
  const contexts = new Map<string, SessionPermissionContext | null>()
  const service = new McpServerService({
    store: new FakeStorePort(),
    clock,
    registry: new ToolRegistry(),
    runtime,
    ...(options.builtins !== undefined ? { builtins: options.builtins } : {}),
    sessionPermission: (sessionId) => contexts.get(sessionId) ?? null,
    ...(options.defaultPermission !== undefined
      ? { defaultPermission: () => options.defaultPermission ?? null }
      : {}),
  })
  // Builtins are never created: they connect through the runtime and appear
  // via the service's builtin definitions.
  for (const definition of options.builtins ?? []) {
    runtime.emitState(definition.id, { state: 'connected' })
    runtime.setTools(definition.id, TOOLS)
  }
  const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
  runtime.emitState(server.id, { state: 'connected' })
  runtime.setTools(server.id, TOOLS)
  return { service, runtime, serverId: server.id, clock, contexts }
}

describe('McpServerService.callTool without a session (legacy shape)', () => {
  it('keeps the plain McpToolCallResult contract (card R6.4 §5)', async () => {
    const { service, runtime, serverId } = await setup()
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'pong' }] })
    const result = await service.callToolUnchecked(serverId, 'estimate', {})
    expect(result).toEqual({ content: [{ type: 'text', text: 'pong' }], isError: false })
    expect(runtime.calls).toHaveLength(1)
    // R32a: the legacy route has no session, so the runtime call adds none.
    expect(runtime.calls[0]?.options).not.toHaveProperty('sessionId')
  })

  it('the union wraps the legacy result as { result } when no session is given', async () => {
    const { service, runtime, serverId } = await setup()
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'pong' }] })
    const outcome = await service.callTool(serverId, 'estimate', {})
    expect(outcome).toEqual({ result: { content: [{ type: 'text', text: 'pong' }], isError: false } })
  })

  it('carries the R23 meta passthrough on the route result', async () => {
    const { service, runtime, serverId } = await setup()
    runtime.enqueueCallResults({ ok: true, output: { done: true }, meta: { ui: { resourceUri: 'ui://x/wizard' } } })
    const result = await service.callToolUnchecked(serverId, 'estimate', {})
    expect(result).toEqual({
      content: [{ type: 'text', text: '{"done":true}' }],
      isError: false,
      meta: { ui: { resourceUri: 'ui://x/wizard' } },
    })
  })

  it('passes the R33 clamped timeoutHint to the route call', async () => {
    const { service, runtime, serverId } = await setup()
    runtime.setTools(serverId, [
      { name: 'slow', description: 'Slow', inputSchema: { type: 'object' }, annotations: { timeoutHint: 9_999_999 } },
    ])
    await service.callToolUnchecked(serverId, 'slow', {})
    expect(runtime.calls[0]?.options).toMatchObject({ timeoutMs: 600_000 })
  })
})

describe('McpServerService.callTool with a session (R28/E20–E23)', () => {
  it('E21: an allowed verdict calls once and answers 200-shaped, no pending', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', { ...DEFAULT, sandbox: 'full-access' })
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'est' }] })
    const outcome = await service.callTool(serverId, 'estimate', { x: 1 }, { sessionId: 's_1' })
    expect(outcome).toEqual({ result: { content: [{ type: 'text', text: 'est' }], isError: false } })
    // R32a: the App-forwarded route hands its session to the runtime call, so
    // the built-in servers resolve their workspace root per session.
    expect(runtime.calls).toEqual([
      { serverId, tool: 'estimate', args: { x: 1 }, options: { sessionId: 's_1' } },
    ])
  })

  it('a user-server READ tool asks like a model call (〔2026-12-29 补 · 安全审查〕: read/outside under the table)', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', DEFAULT) // read/outside → ask under the table
    const outcome = await service.callTool(serverId, 'estimate', { x: 1 }, { sessionId: 's_1' })
    expect(outcome).toEqual({ pending: { approvalId: 'app_1', options: ['allow-once', 'deny'] } })
    expect(runtime.calls).toHaveLength(0)
  })

  it('〔2026-12-29 补 · 安全审查〕policy never denies the read-annotated call before the server runs it', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', { ...DEFAULT, policy: 'never' }) // read/outside asks, `never` collapses to deny
    await expect(service.callTool(serverId, 'estimate', { x: 1 }, { sessionId: 's_1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(runtime.calls).toHaveLength(0)
  })

  it('〔2026-12-29 补 · 安全审查〕an explicit deny rule denies the App-forwarded read call', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', { ...DEFAULT, rules: [{ tool: 'mcp__m-1__estimate', decision: 'deny' }] })
    await expect(service.callTool(serverId, 'estimate', { x: 1 }, { sessionId: 's_1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(runtime.calls).toHaveLength(0)
    await expect(service.resolveAppApproval('app_1', 'allow-once')).rejects.toMatchObject({
      code: 'APPROVAL_NOT_FOUND',
    })
  })

  it('〔2026-12-29 补 · 安全审查〕an allow-once answer releases the read ask and the call resolves once', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', DEFAULT) // read/outside → ask under on-request
    const first = await service.callTool(serverId, 'estimate', { x: 1 }, { sessionId: 's_1' })
    expect(first).toEqual({ pending: { approvalId: 'app_1', options: ['allow-once', 'deny'] } })
    await expect(service.resolveAppApproval('app_1', 'allow-once')).resolves.toEqual({
      approvalId: 'app_1',
      decision: 'allow-once',
    })
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'est' }] })
    const retry = await service.callTool(serverId, 'estimate', { x: 1 }, { sessionId: 's_1', approvalId: 'app_1' })
    expect(retry).toEqual({ result: { content: [{ type: 'text', text: 'est' }], isError: false } })
    expect(runtime.calls).toEqual([
      { serverId, tool: 'estimate', args: { x: 1 }, options: { sessionId: 's_1' } },
    ])
  })

  it('E22: an ask registers app_1, calls nothing and answers the pending shape', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', DEFAULT) // execute/outside under workspace-write → ask
    const outcome = await service.callTool(serverId, 'split', { file: 'a.xlsx' }, { sessionId: 's_1' })
    expect(outcome).toEqual({ pending: { approvalId: 'app_1', options: ['allow-once', 'deny'] } })
    expect(runtime.calls).toHaveLength(0)
  })

  it('E22: allow-once → the resent call executes exactly once and consumes the record', async () => {
    const { service, runtime, serverId, contexts, clock } = await setup()
    contexts.set('s_1', DEFAULT)
    const first = await service.callTool(serverId, 'split', { file: 'a.xlsx' }, { sessionId: 's_1' })
    expect(first).toEqual({ pending: { approvalId: 'app_1', options: ['allow-once', 'deny'] } })
    await expect(service.resolveAppApproval('app_1', 'allow-once')).resolves.toEqual({
      approvalId: 'app_1',
      decision: 'allow-once',
    })
    clock.advance(1000)
    const retry = await service.callTool(serverId, 'split', { file: 'a.xlsx' }, { sessionId: 's_1', approvalId: 'app_1' })
    expect(retry).toMatchObject({ result: { isError: false } })
    expect(runtime.calls).toHaveLength(1)
    // Single use: the same approvalId cannot drive a second call.
    await expect(
      service.callTool(serverId, 'split', { file: 'a.xlsx' }, { sessionId: 's_1', approvalId: 'app_1' }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' })
    expect(runtime.calls).toHaveLength(1)
    // The consumed record still counts as resolved for a late re-answer (E22 409).
    await expect(service.resolveAppApproval('app_1', 'deny')).rejects.toMatchObject({ code: 'APPROVAL_CONFLICT' })
  })

  it('E22: deny answers PERMISSION_DENIED on the retry', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', DEFAULT)
    await service.callTool(serverId, 'split', {}, { sessionId: 's_1' })
    await expect(service.resolveAppApproval('app_1', 'deny')).resolves.toEqual({
      approvalId: 'app_1',
      decision: 'deny',
    })
    await expect(
      service.callTool(serverId, 'split', {}, { sessionId: 's_1', approvalId: 'app_1' }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(runtime.calls).toHaveLength(0)
  })

  it('E22: unknown, mismatched-args and expired approval ids answer APPROVAL_NOT_FOUND', async () => {
    const { service, runtime, serverId, contexts, clock } = await setup()
    contexts.set('s_1', DEFAULT)
    await service.callTool(serverId, 'split', { file: 'a.xlsx' }, { sessionId: 's_1' })
    await expect(service.resolveAppApproval('app_9', 'allow-once')).rejects.toMatchObject({
      code: 'APPROVAL_NOT_FOUND',
    })
    // Unknown id on the call path.
    await expect(
      service.callTool(serverId, 'split', { file: 'a.xlsx' }, { sessionId: 's_1', approvalId: 'app_9' }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' })
    // Valid id, different arguments.
    await expect(
      service.callTool(serverId, 'split', { file: 'b.xlsx' }, { sessionId: 's_1', approvalId: 'app_1' }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' })
    // Expired (10 minutes) record.
    clock.advance(600_000)
    await expect(
      service.callTool(serverId, 'split', { file: 'a.xlsx' }, { sessionId: 's_1', approvalId: 'app_1' }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' })
    // Expired records also stop resolving.
    await expect(service.resolveAppApproval('app_1', 'allow-once')).rejects.toMatchObject({
      code: 'APPROVAL_NOT_FOUND',
    })
    expect(runtime.calls).toHaveLength(0)
  })

  it('E22: a mismatched server answers APPROVAL_NOT_FOUND too', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', DEFAULT)
    const second = await service.create({ name: 'two', transport: 'stdio', command: 'b' })
    runtime.emitState(second.server.id, { state: 'connected' })
    runtime.setTools(second.server.id, TOOLS)
    await service.callTool(serverId, 'split', {}, { sessionId: 's_1' })
    await expect(service.resolveAppApproval('app_1', 'allow-once')).resolves.toEqual({
      approvalId: 'app_1',
      decision: 'allow-once',
    })
    await expect(
      service.callTool(second.server.id, 'split', {}, { sessionId: 's_1', approvalId: 'app_1' }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' })
    expect(runtime.calls).toHaveLength(0)
  })

  it('E22: a deny verdict answers PERMISSION_DENIED immediately, without a pending record', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', { ...DEFAULT, policy: 'never' }) // ask collapses to deny
    await expect(service.callTool(serverId, 'split', {}, { sessionId: 's_1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(runtime.calls).toHaveLength(0)
    await expect(service.resolveAppApproval('app_1', 'allow-once')).rejects.toMatchObject({
      code: 'APPROVAL_NOT_FOUND',
    })
  })

  it('an unknown session answers SESSION_NOT_FOUND', async () => {
    const { service, serverId } = await setup()
    await expect(service.callTool(serverId, 'estimate', {}, { sessionId: 's_none' })).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND',
    })
  })

  it('E23: a tool whose visibility lacks app answers TOOL_NOT_FOUND without calling', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    contexts.set('s_1', { ...DEFAULT, sandbox: 'full-access' })
    // `secret` is bound with visibility ['model'] — the App may not call it.
    await expect(service.callTool(serverId, 'secret', {}, { sessionId: 's_1' })).rejects.toMatchObject({
      code: 'TOOL_NOT_FOUND',
    })
    await expect(service.callTool(serverId, 'missing', {}, { sessionId: 's_1' })).rejects.toMatchObject({
      code: 'TOOL_NOT_FOUND',
    })
    expect(runtime.calls).toHaveLength(0)
  })

  it('E23: an app-only tool is callable through the forwarding path', async () => {
    const { service, runtime, serverId, contexts } = await setup()
    // execute/outside always asks under the table (R3); an allow rule passes.
    contexts.set('s_1', { ...DEFAULT, rules: [{ tool: 'mcp__m-1__panel', decision: 'allow' }] })
    runtime.enqueueCallResults({ ok: true, output: 'panel' })
    const outcome = await service.callTool(serverId, 'panel', {}, { sessionId: 's_1' })
    expect(outcome).toMatchObject({ result: { isError: false } })
    expect(runtime.calls[0]).toMatchObject({ tool: 'panel' })
  })
})

describe('McpServerService.callTool on a builtin server (R11 〔2026-12-10 修订〕)', () => {
  it('E21: the builtin read tool executes under the default mode, no pending', async () => {
    const { service, runtime, contexts } = await setup({ builtins: [{ id: 'b1', name: 'Excel' }] })
    contexts.set('s_1', DEFAULT)
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'est' }] })
    const outcome = await service.callTool('b1', 'estimate', {}, { sessionId: 's_1' })
    // read+workspace allows outright in every sandbox (S-03 R3 table).
    expect(outcome).toEqual({ result: { content: [{ type: 'text', text: 'est' }], isError: false } })
    expect(runtime.calls).toEqual([{ serverId: 'b1', tool: 'estimate', args: {}, options: { sessionId: 's_1' } }])
  })

  it('the builtin execute tool asks (execute+workspace → ask in the default sandbox)', async () => {
    const { service, runtime, contexts } = await setup({ builtins: [{ id: 'b1', name: 'Excel' }] })
    contexts.set('s_1', DEFAULT) // workspace-write sandbox, on-request policy
    const outcome = await service.callTool('b1', 'split', {}, { sessionId: 's_1' })
    expect(outcome).toEqual({ pending: { approvalId: 'app_1', options: ['allow-once', 'deny'] } })
    expect(runtime.calls).toHaveLength(0)
  })
})

describe('McpServerService.callTool with sessionId: null (R28 〔2026-12-11 修订〕 · 卡 R8.5)', () => {
  /**
   * The default facts a no-session App is judged with (R28 修订) — here with
   * the settings default sandbox at `workspace-write`, so the builtin's read
   * tools pass outright (read+workspace allows in every sandbox, R3) while
   * its execute tools ask.
   */
  const DEFAULT_FACTS: SessionPermissionContext = {
    sandbox: 'workspace-write',
    policy: 'on-request',
    rules: [],
    mode: undefined,
  }

  it('a builtin read tool executes on the default facts and the port options carry no sessionId', async () => {
    const { service, runtime } = await setup({
      builtins: [{ id: 'b1', name: 'Excel' }],
      defaultPermission: DEFAULT_FACTS,
    })
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'est' }] })
    const outcome = await service.callTool('b1', 'estimate', { x: 1 }, { sessionId: null })
    expect(outcome).toEqual({ result: { content: [{ type: 'text', text: 'est' }], isError: false } })
    // R32a 修订: the no-session App must not put a session into _meta — the
    // builtin resolves its workspace from the "no session" side.
    expect(runtime.calls).toEqual([{ serverId: 'b1', tool: 'estimate', args: { x: 1 }, options: {} }])
  })

  it('〔2026-12-29 补 · 安全审查〕a user-server read tool asks on the default facts (pending, not a result)', async () => {
    const { service, runtime, serverId } = await setup({ defaultPermission: DEFAULT_FACTS })
    const outcome = await service.callTool(serverId, 'estimate', { x: 1 }, { sessionId: null })
    expect(outcome).toEqual({ pending: { approvalId: 'app_1', options: ['allow-once', 'deny'] } })
    expect(runtime.calls).toHaveLength(0)
  })

  it('a builtin execute tool asks on the default facts and the tool did not run', async () => {
    const { service, runtime } = await setup({
      builtins: [{ id: 'b1', name: 'Excel' }],
      defaultPermission: DEFAULT_FACTS,
    })
    const outcome = await service.callTool('b1', 'split', { file: 'a.xlsx' }, { sessionId: null })
    expect(outcome).toEqual({ pending: { approvalId: 'app_1', options: ['allow-once', 'deny'] } })
    expect(runtime.calls).toHaveLength(0)
  })

  it('allow-once releases exactly one approvalId retry of the no-session call', async () => {
    const { service, runtime } = await setup({
      builtins: [{ id: 'b1', name: 'Excel' }],
      defaultPermission: DEFAULT_FACTS,
    })
    await service.callTool('b1', 'split', { file: 'a.xlsx' }, { sessionId: null })
    await expect(service.resolveAppApproval('app_1', 'allow-once')).resolves.toEqual({
      approvalId: 'app_1',
      decision: 'allow-once',
    })
    const retry = await service.callTool('b1', 'split', { file: 'a.xlsx' }, { sessionId: null, approvalId: 'app_1' })
    expect(retry).toMatchObject({ result: { isError: false } })
    expect(runtime.calls).toHaveLength(1)
    // Single use: the consumed approvalId no longer exists for calls.
    await expect(
      service.callTool('b1', 'split', { file: 'a.xlsx' }, { sessionId: null, approvalId: 'app_1' }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' })
    expect(runtime.calls).toHaveLength(1)
  })

  it('a deny answer makes the no-session retry PERMISSION_DENIED', async () => {
    const { service, runtime } = await setup({
      builtins: [{ id: 'b1', name: 'Excel' }],
      defaultPermission: DEFAULT_FACTS,
    })
    await service.callTool('b1', 'split', {}, { sessionId: null })
    await expect(service.resolveAppApproval('app_1', 'deny')).resolves.toEqual({
      approvalId: 'app_1',
      decision: 'deny',
    })
    await expect(
      service.callTool('b1', 'split', {}, { sessionId: null, approvalId: 'app_1' }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(runtime.calls).toHaveLength(0)
  })

  it('without defaultPermission a no-session call is PERMISSION_DENIED and never reaches the port', async () => {
    const { service, runtime, serverId } = await setup()
    await expect(service.callTool(serverId, 'estimate', {}, { sessionId: null })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(runtime.calls).toHaveLength(0)
  })
})
