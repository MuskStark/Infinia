// Card R6.7 §2 acceptance (specs/mcp R28, E19/E21/E22/E23): the App-initiated
// tools/call — pass-through for visible tools, the confirmation round-trip,
// the visibility check, and the coded failure mapping.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@infinia/v2-client'

import { createAppBridge } from './bridge.js'
import {
  callErrorOf,
  extra,
  fakeWindow,
  initialize,
  makeDeps,
  type CallToolOutcome,
  type CallToolParams,
} from './bridgeTestSupport.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('tools/call from the App (R28)', () => {
  it('E21: a visible tool passes straight through — one callTool, no confirm', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const params = { name: 'estimate', arguments: { path: 'w.xlsx' } } as CallToolParams
    const result = await hosted.bridge.oncalltool?.(params, extra)
    expect(result).toEqual({ content: [{ type: 'text', text: 'ok' }], isError: false })
    expect(deps.callTool).toHaveBeenCalledTimes(1)
    expect(deps.callTool).toHaveBeenCalledWith('m1', { name: 'estimate', arguments: { path: 'w.xlsx' }, sessionId: 's_1' })
    expect(deps.confirm).not.toHaveBeenCalled()
    expect(deps.resolveAppApproval).not.toHaveBeenCalled()
    expect(hosted.calls.map((c) => c.outcome)).toEqual(['ok'])
  })

  it('E22: a pending ask confirmed by the user resolves allow-once and retries with the approvalId', async () => {
    const deps = makeDeps({
      callTool: vi
        .fn<() => Promise<CallToolOutcome>>()
        .mockResolvedValueOnce({ kind: 'pending', approvalId: 'app_1', options: ['allow-once', 'deny'] })
        .mockResolvedValueOnce({ kind: 'result', result: { content: [], isError: false } }),
    })
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const params = { name: 'split', arguments: { plan: {} } } as CallToolParams
    const result = await hosted.bridge.oncalltool?.(params, extra)
    expect(result).toEqual({ content: [], isError: false })
    expect(deps.confirm).toHaveBeenCalledWith({ kind: 'tool', tool: 'split', input: { plan: {} } })
    expect(deps.resolveAppApproval).toHaveBeenCalledWith('app_1', 'allow-once')
    expect(deps.callTool).toHaveBeenLastCalledWith('m1', {
      name: 'split',
      arguments: { plan: {} },
      sessionId: 's_1',
      approvalId: 'app_1',
    })
  })

  it('E22: declining resolves deny and answers "tool call denied by user" without retrying', async () => {
    const deps = makeDeps({
      callTool: vi.fn<() => Promise<CallToolOutcome>>().mockResolvedValueOnce({ kind: 'pending', approvalId: 'app_1', options: ['allow-once', 'deny'] }),
      confirm: vi.fn(async () => false),
    })
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const params = { name: 'split', arguments: {} } as CallToolParams
    const error = await callErrorOf(hosted.bridge.oncalltool?.(params, extra) ?? Promise.resolve())
    expect(error.message).toBe('tool call denied by user')
    expect(error.code).toBe(-32000)
    expect(deps.resolveAppApproval).toHaveBeenCalledWith('app_1', 'deny')
    expect(deps.callTool).toHaveBeenCalledTimes(1)
    expect(hosted.calls.at(-1)?.outcome).toBe('denied')
  })

  it('E23: an unknown or model-only tool answers "unknown tool" and never calls', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const unknown = await callErrorOf(hosted.bridge.oncalltool?.({ name: 'mcp__m2__echo', arguments: {} } as CallToolParams, extra) ?? Promise.resolve())
    expect(unknown.message).toBe('unknown tool')
    expect(unknown.code).toBe(-32602)
    const invisible = await callErrorOf(hosted.bridge.oncalltool?.({ name: 'secret', arguments: {} } as CallToolParams, extra) ?? Promise.resolve())
    expect(invisible.message).toBe('unknown tool')
    expect(invisible.code).toBe(-32602)
    expect(deps.callTool).not.toHaveBeenCalled()
    expect(deps.confirm).not.toHaveBeenCalled()
  })

  it('a coded 403 reads as a denial, other failures as "<code>: tool call failed"', async () => {
    const deps = makeDeps({
      callTool: vi.fn<() => Promise<CallToolOutcome>>().mockRejectedValueOnce(new ApiError({ status: 403, code: 'PERMISSION_DENIED', message: 'denied' })),
    })
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const denied = await callErrorOf(hosted.bridge.oncalltool?.({ name: 'split', arguments: {} } as CallToolParams, extra) ?? Promise.resolve())
    expect(denied.message).toBe('tool call denied by user')
    expect(denied.code).toBe(-32000)

    const deps2 = makeDeps({
      callTool: vi.fn<() => Promise<CallToolOutcome>>().mockRejectedValue(new ApiError({ status: 502, code: 'UPSTREAM_MCP_FAILED', message: 'upstream' })),
    })
    const hosted2 = createAppBridge(deps2)
    await initialize(hosted2, fakeWindow().target)
    const failed = await callErrorOf(hosted2.bridge.oncalltool?.({ name: 'split', arguments: {} } as CallToolParams, extra) ?? Promise.resolve())
    expect(failed.message).toBe('UPSTREAM_MCP_FAILED: tool call failed')
    expect(failed.code).toBe(-32000)
  })

  it('E19: a tools/call before the handshake gets an error response', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    const error = await callErrorOf(hosted.bridge.oncalltool?.({ name: 'estimate', arguments: {} } as CallToolParams, extra) ?? Promise.resolve())
    expect(error.message).toBe('tool call before initialized')
    expect(deps.callTool).not.toHaveBeenCalled()
  })

  it('the result `_meta` rides through from the route answer', async () => {
    const deps = makeDeps({
      callTool: vi.fn<() => Promise<CallToolOutcome>>(async () => ({
        kind: 'result',
        result: { content: [], isError: false, meta: { ui: { resourceUri: 'ui://x/wizard' } } },
      })),
    })
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const result = await hosted.bridge.oncalltool?.({ name: 'estimate', arguments: {} } as CallToolParams, extra)
    expect(result).toEqual({ content: [], isError: false, _meta: { ui: { resourceUri: 'ui://x/wizard' } } })
  })

  it('〔2026-12-11 修订 · 卡 R8.5〕a session-less App keeps sessionId: null in the callTool body (E239/R124 ④)', async () => {
    const deps = makeDeps({ sessionId: null })
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    await hosted.bridge.oncalltool?.({ name: 'estimate', arguments: { path: 'w.xlsx' } } as CallToolParams, extra)
    expect(deps.callTool).toHaveBeenCalledWith('m1', {
      name: 'estimate',
      arguments: { path: 'w.xlsx' },
      sessionId: null,
    })
  })
})
