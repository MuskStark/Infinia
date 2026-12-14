import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import { callReachesOutside } from '../excel/paths.js'
import type { SessionPermissionContext } from '../session/permission-context.js'
import { ToolRegistry } from '../tools/index.js'
import { McpServerService } from './service.js'
import type { McpBuiltinDefinition } from './service-builtin.js'
import { FakeRuntime } from './testing.js'
import type { McpToolListing } from './types.js'

/**
 * S-07 R28 〔2026-12-12 实施修订〕 / E34 (card R9.9): the App-forwarded call
 * of a builtin is judged with THIS call's capability — a call whose paths are
 * absolute is `outside`, every other call keeps `workspace`.
 */

const TOOLS: McpToolListing[] = [
  { name: 'analyze', description: 'Analyze', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'estimate', description: 'Estimate', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'split', description: 'Split', inputSchema: { type: 'object' } },
]

type Sandbox = SessionPermissionContext['sandbox']

const FACTS = (sandbox: Sandbox): SessionPermissionContext => ({
  sandbox,
  policy: 'on-request',
  rules: [],
  mode: undefined,
})

const PLAN = { source: 'orders.xlsx', by: { mode: 'rules', rules: [{ sheet: 'Orders', whole: true }] } }

async function setup(reachesOutside?: McpBuiltinDefinition['reachesOutside']): Promise<{
  service: McpServerService
  runtime: FakeRuntime
  contexts: Map<string, SessionPermissionContext | null>
}> {
  const runtime = new FakeRuntime()
  const contexts = new Map<string, SessionPermissionContext | null>()
  const service = new McpServerService({
    store: new FakeStorePort(),
    clock: new FakeClock(0),
    registry: new ToolRegistry(),
    runtime,
    builtins: [{ id: 'excel', name: 'Excel Splitter', ...(reachesOutside !== undefined ? { reachesOutside } : {}) }],
    sessionPermission: (sessionId) => contexts.get(sessionId) ?? null,
  })
  runtime.emitState('excel', { state: 'connected' })
  runtime.setTools('excel', TOOLS)
  contexts.set('s_1', FACTS('workspace-write'))
  return { service, runtime, contexts }
}

const PENDING = (approvalId: string) => ({ pending: { approvalId, options: ['allow-once', 'deny'] } })

describe('App-forwarded calls of a builtin that declares reachesOutside (E34)', () => {
  it('workspace-write: relative paths pass or ask as before, an absolute path always asks', async () => {
    const { service, runtime } = await setup(callReachesOutside)
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'sheets' }] })
    const inside = await service.callTool('excel', 'analyze', { path: 'orders.xlsx' }, { sessionId: 's_1' })
    expect(inside).toMatchObject({ result: { isError: false } })

    expect(await service.callTool('excel', 'analyze', { path: '/data/orders.xlsx' }, { sessionId: 's_1' })).toEqual(
      PENDING('app_1'),
    )
    expect(await service.callTool('excel', 'split', { plan: PLAN }, { sessionId: 's_1' })).toEqual(PENDING('app_2'))
    expect(
      await service.callTool('excel', 'split', { plan: PLAN, outputDir: '/data/out/' }, { sessionId: 's_1' }),
    ).toEqual(PENDING('app_3'))
    // Only the relative read reached the server.
    expect(runtime.calls.map((call) => call.tool)).toEqual(['analyze'])
  })

  it('the ask is registered with the exact arguments: only the same call may use it', async () => {
    const { service, runtime } = await setup(callReachesOutside)
    await service.callTool('excel', 'analyze', { path: '/data/orders.xlsx' }, { sessionId: 's_1' })
    await service.resolveAppApproval('app_1', 'allow-once')
    await expect(
      service.callTool('excel', 'analyze', { path: '/data/other.xlsx' }, { sessionId: 's_1', approvalId: 'app_1' }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' })
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'sheets' }] })
    const retry = await service.callTool(
      'excel',
      'analyze',
      { path: '/data/orders.xlsx' },
      { sessionId: 's_1', approvalId: 'app_1' },
    )
    expect(retry).toMatchObject({ result: { isError: false } })
    expect(runtime.calls).toHaveLength(1)
  })

  it('a declined ask answers PERMISSION_DENIED on the retry and the tool never runs', async () => {
    const { service, runtime } = await setup(callReachesOutside)
    await service.callTool('excel', 'estimate', { plan: { ...PLAN, source: '/data/orders.xlsx' } }, { sessionId: 's_1' })
    await service.resolveAppApproval('app_1', 'deny')
    await expect(
      service.callTool(
        'excel',
        'estimate',
        { plan: { ...PLAN, source: '/data/orders.xlsx' } },
        { sessionId: 's_1', approvalId: 'app_1' },
      ),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(runtime.calls).toHaveLength(0)
  })

  it('full-access: the outside read and the workspace write pass, the outside write still asks', async () => {
    const { service, runtime, contexts } = await setup(callReachesOutside)
    contexts.set('s_1', FACTS('full-access'))
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'ok' }] })
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'ok' }] })
    const read = await service.callTool('excel', 'estimate', { plan: { ...PLAN, source: '/data/orders.xlsx' } }, {
      sessionId: 's_1',
    })
    expect(read).toMatchObject({ result: { isError: false } })
    const write = await service.callTool('excel', 'split', { plan: PLAN, outputDir: 'out/' }, { sessionId: 's_1' })
    expect(write).toMatchObject({ result: { isError: false } })
    expect(await service.callTool('excel', 'split', { plan: PLAN, outputDir: '/data/out/' }, { sessionId: 's_1' })).toEqual(
      PENDING('app_1'),
    )
  })

  it('read-only: the relative read passes, the absolute read asks', async () => {
    const { service, runtime, contexts } = await setup(callReachesOutside)
    contexts.set('s_1', FACTS('read-only'))
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'ok' }] })
    const inside = await service.callTool('excel', 'analyze', { path: 'orders.xlsx' }, { sessionId: 's_1' })
    expect(inside).toMatchObject({ result: { isError: false } })
    expect(await service.callTool('excel', 'analyze', { path: '/data/orders.xlsx' }, { sessionId: 's_1' })).toEqual(
      PENDING('app_1'),
    )
  })

  it('without the declaration every call of the builtin stays workspace, as before the revision', async () => {
    const { service, runtime } = await setup()
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'ok' }] })
    const outcome = await service.callTool('excel', 'analyze', { path: '/data/orders.xlsx' }, { sessionId: 's_1' })
    expect(outcome).toMatchObject({ result: { isError: false } })
  })
})
