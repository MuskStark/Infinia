// Card R6.7 §2 acceptance (specs/mcp R27/R28/R30, E27/E29): the host side's
// remaining surface — ui/open-link, ui/message, the forwarded resources and
// tools reads, the size/handshake lifecycle, and the message guard.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAppBridge } from './bridge.js'
import {
  asOnmessage,
  callErrorOf,
  extra,
  fakeWindow,
  initialize,
  makeDeps,
  type Bridge,
} from './bridgeTestSupport.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('ui/open-link and ui/message (R30, E29)', () => {
  it('a confirmed link goes to the host browser; a declined one is denied', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const result = await hosted.bridge.onopenlink?.({ url: 'https://example.com/doc' }, extra)
    expect(result).toEqual({})
    expect(deps.openExternal).toHaveBeenCalledWith('https://example.com/doc')

    const declined = makeDeps({ confirm: vi.fn(async () => false) })
    const hosted2 = createAppBridge(declined)
    await initialize(hosted2, fakeWindow().target)
    const error = await callErrorOf(hosted2.bridge.onopenlink?.({ url: 'https://example.com/doc' }, extra) ?? Promise.resolve())
    expect(error.message).toBe('link denied by user')
    expect(error.code).toBe(-32000)
    expect(declined.openExternal).not.toHaveBeenCalled()
  })

  it('a javascript: URL is an unsupported link without a confirm', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const error = await callErrorOf(hosted.bridge.onopenlink?.({ url: 'javascript:alert(1)' }, extra) ?? Promise.resolve())
    expect(error.message).toBe('unsupported link')
    expect(error.code).toBe(-32602)
    expect(deps.confirm).not.toHaveBeenCalled()
    expect(deps.openExternal).not.toHaveBeenCalled()
  })

  it('a confirmed ui/message puts the text into the draft', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const result = await hosted.bridge.onmessage?.(
      { role: 'user', content: [{ type: 'text', text: '已拆出 3 个文件' }] },
      extra,
    )
    expect(result).toEqual({})
    expect(deps.setDraft).toHaveBeenCalledWith('已拆出 3 个文件')
  })

  it('role assistant / empty or non-text content are invalid messages; a refusal is denied', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const role = await callErrorOf(
      hosted.bridge.onmessage?.({ role: 'assistant', content: [{ type: 'text', text: 'x' }] } as unknown as Parameters<
        NonNullable<Bridge['onmessage']>
      >[0], extra) ?? Promise.resolve(),
    )
    expect(role.message).toBe('invalid message')
    expect(role.code).toBe(-32602)
    const empty = await callErrorOf(hosted.bridge.onmessage?.({ role: 'user', content: [] }, extra) ?? Promise.resolve())
    expect(empty.message).toBe('invalid message')
    const image = await callErrorOf(
      hosted.bridge.onmessage?.({ role: 'user', content: [{ type: 'image', data: 'x', mimeType: 'image/png' }] }, extra) ??
        Promise.resolve(),
    )
    expect(image.message).toBe('invalid message')

    const declined = makeDeps({ confirm: vi.fn(async () => false) })
    const hosted2 = createAppBridge(declined)
    await initialize(hosted2, fakeWindow().target)
    const denied = await callErrorOf(hosted2.bridge.onmessage?.({ role: 'user', content: [{ type: 'text', text: 'x' }] }, extra) ?? Promise.resolve())
    expect(denied.message).toBe('message denied by user')
    expect(denied.code).toBe(-32000)
    expect(declined.setDraft).not.toHaveBeenCalled()
  })
})

describe('resources/read and tools/list from the App (R28)', () => {
  it('reads only ui:// resources of the owning server', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    await initialize(hosted, fakeWindow().target)
    const result = await hosted.bridge.onreadresource?.({ uri: 'ui://x/wizard' }, extra)
    expect(result).toEqual({
      contents: [{ uri: 'ui://x/wizard', mimeType: 'text/html;profile=mcp-app', text: '<html></html>' }],
    })
    expect(deps.readResource).toHaveBeenCalledWith('m1', 'ui://x/wizard')
    const error = await callErrorOf(hosted.bridge.onreadresource?.({ uri: 'file:///etc/passwd' }, extra) ?? Promise.resolve())
    expect(error.code).toBe(-32602)
    expect(deps.readResource).toHaveBeenCalledTimes(1)
  })

  it('answers tools/list with names, descriptions and a bare object schema', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    const { target, posts } = fakeWindow()
    const { transport } = await initialize(hosted, target)
    await asOnmessage(transport)({ jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} })
    await vi.waitFor(() => {
      const response = posts.at(-1) as { id?: number; result?: { tools?: { name: string; inputSchema: { type: string } }[] } }
      expect(response.id).toBe(7)
      expect(response.result?.tools).toEqual([
        { name: 'estimate', description: 'estimate', inputSchema: { type: 'object' } },
        { name: 'split', description: 'split', inputSchema: { type: 'object' } },
        { name: 'secret', description: 'hidden', inputSchema: { type: 'object' } },
      ])
    }, { timeout: 5000 })
  })

  it('answers resources/list with an empty page and leaves sampling unanswered (-32601)', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    const { target, posts } = fakeWindow()
    const { transport } = await initialize(hosted, target)
    await asOnmessage(transport)({ jsonrpc: '2.0', id: 1, method: 'resources/list', params: {} })
    await asOnmessage(transport)({ jsonrpc: '2.0', id: 2, method: 'sampling/createMessage', params: {} })
    // The -32601 answer is synchronous, the list answer rides the async
    // handler — the two responses may land in either order.
    await vi.waitFor(() => {
      const responses = posts as { id?: number; result?: unknown; error?: { code?: number } }[]
      const listResponse = responses.find((frame) => frame.id === 1)
      const samplingResponse = responses.find((frame) => frame.id === 2)
      expect(listResponse?.result).toEqual({ resources: [] })
      expect(samplingResponse?.error?.code).toBe(-32601)
    }, { timeout: 5000 })
  })
})

describe('lifecycle (R27)', () => {
  it('onsizechange reports Math.ceil(height) clamped to [80, 640]', () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    hosted.bridge.onsizechange?.({ height: 1000 })
    hosted.bridge.onsizechange?.({ height: 20 })
    hosted.bridge.onsizechange?.({ height: 123.4 })
    expect(deps.onHeight).toHaveBeenNthCalledWith(1, 640)
    expect(deps.onHeight).toHaveBeenNthCalledWith(2, 80)
    expect(deps.onHeight).toHaveBeenNthCalledWith(3, 124)
  })

  it('initialized fires onReady and clears the handshake timer; dispose closes the bridge', async () => {
    const deps = makeDeps({ timeoutMs: 50 })
    const hosted = createAppBridge(deps)
    const { target } = fakeWindow()
    await initialize(hosted, target)
    expect(deps.onReady).toHaveBeenCalledTimes(1)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(deps.onTimeout).not.toHaveBeenCalled()
    await hosted.dispose()
  })

  it('a handshake that never completes reports onTimeout', async () => {
    const deps = makeDeps({ timeoutMs: 20 })
    const hosted = createAppBridge(deps)
    hosted.transportFor(fakeWindow().target)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(deps.onTimeout).toHaveBeenCalledTimes(1)
    await hosted.dispose()
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(deps.onTimeout).toHaveBeenCalledTimes(1)
  })

  it('drops foreign-source and oversized messages before the protocol sees them (E27)', async () => {
    const deps = makeDeps()
    const hosted = createAppBridge(deps)
    const { target } = fakeWindow()
    const transport = hosted.transportFor(target)
    const onmessage = vi.fn()
    transport.onmessage = onmessage
    await transport.start()
    // A message whose `source` is not the iframe window is dropped silently.
    window.dispatchEvent(new MessageEvent('message', { source: window, data: { jsonrpc: '2.0', method: 'ping' } }))
    expect(onmessage).not.toHaveBeenCalled()
    // A valid frame over 256 KiB serialized is dropped silently too.
    const big = { jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'x'.repeat(256 * 1024 + 1) } }
    await asOnmessage(transport)(big)
    expect(onmessage).not.toHaveBeenCalled()
    await asOnmessage(transport)({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'ok' } })
    expect(onmessage).toHaveBeenCalledTimes(1)
    await hosted.dispose()
  })
})
