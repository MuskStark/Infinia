// Card R6.7 §2 acceptance (specs/mcp R26/E26, R28/E22): the App card's
// review state for declared origins, and the in-card confirmations for
// App-initiated calls — deny without a retry, allow with the approvalId.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { AppCard } from './AppCard.js'
import {
  cleanupAppCardTests,
  fakeApi,
  harnessWith,
  installFakeIntersectionObserver,
  iframeOf,
  postFromFrame,
  readResult,
  tick,
} from './AppCardTestSupport.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(installFakeIntersectionObserver)

afterEach(cleanupAppCardTests)

describe('AppCard review for declared origins (E26)', () => {
  it('declared origins ask for confirmation before the iframe mounts', async () => {
    const api = fakeApi({
      readResource: vi.fn(async () =>
        readResult({ ui: { csp: { resourceDomains: ['https://unpkg.com'], connectDomains: ['https://api.example.com'] } } }),
      ),
    })
    const ApiHarness = harnessWith(api)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_7" autoOpen />
      </ApiHarness>,
    )
    await tick()
    const origins = await waitFor(() => container.querySelector('[data-part="mcp-app-origins"]'))
    expect(origins?.textContent).toContain('https://unpkg.com')
    expect(origins?.textContent).toContain('https://api.example.com')
    expect(container.querySelector('[data-part="mcp-app-frame"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '允许' }))
    const iframe = await waitFor(() => iframeOf(container))
    const srcdoc = iframe.getAttribute('srcdoc') ?? ''
    expect(srcdoc).toContain("script-src 'unsafe-inline' https://unpkg.com")
    expect(srcdoc).toContain('connect-src https://api.example.com')
  })

  it('an invalid declared origin rejects the resource into the failure state', async () => {
    const api = fakeApi({
      readResource: vi.fn(async () => readResult({ ui: { csp: { connectDomains: ['https://127.0.0.1'] } } })),
    })
    const ApiHarness = harnessWith(api)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_8" autoOpen />
      </ApiHarness>,
    )
    await tick()
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-error"]')).toBeTruthy())
    expect(container.querySelector('[data-part="mcp-app-frame"]')).toBeNull()
    expect(container.querySelector('[data-part="mcp-app-origins"]')).toBeNull()
  })
})

describe('AppCard confirmations (R28/E22)', () => {
  it('an App-initiated ask shows the confirm bar; denying answers deny without a retry', async () => {
    const api = fakeApi()
    const callFromApp = vi.fn(async () => ({ kind: 'pending', approvalId: 'app_1', options: ['allow-once', 'deny'] }) as const)
    ;(api.mcp as { callToolFromApp: unknown }).callToolFromApp = callFromApp
    const ApiHarness = harnessWith(api)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_9" autoOpen />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    const win = iframe.contentWindow
    const postSpy = vi.spyOn(win as Window, 'postMessage')
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await tick()
    await postFromFrame(win, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'split', arguments: { plan: { source: 'a.xlsx' } } } })
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-confirm"][role="alertdialog"]')).not.toBeNull())
    const dialog = container.querySelector('[data-part="mcp-app-confirm"][role="alertdialog"]')
    expect(dialog?.textContent).toContain('split')
    expect(dialog?.textContent).toContain('source')
    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
    await waitFor(() => expect(api.mcp.resolveAppApproval).toHaveBeenCalledWith('app_1', 'deny'))
    expect(callFromApp).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      const response = postSpy.mock.calls.map((call) => call[0] as { id?: number; error?: { code: number; message: string } }).find(
        (frame) => frame.id === 5,
      )
      expect(response?.error).toEqual({ code: -32000, message: 'tool call denied by user' })
    })
  })

  it('allowing the ask resolves allow-once and the retry with approvalId answers the frame', async () => {
    const api = fakeApi()
    const callFromApp = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'pending', approvalId: 'app_1', options: ['allow-once', 'deny'] })
      .mockResolvedValue({ kind: 'result', result: { content: [{ type: 'text', text: 'done' }], isError: false } })
    ;(api.mcp as { callToolFromApp: unknown }).callToolFromApp = callFromApp
    const ApiHarness = harnessWith(api)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_10" autoOpen />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    const win = iframe.contentWindow
    const postSpy = vi.spyOn(win as Window, 'postMessage')
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await tick()
    await postFromFrame(win, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'split', arguments: {} } })
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-confirm"]')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '允许' }))
    await waitFor(() => expect(api.mcp.resolveAppApproval).toHaveBeenCalledWith('app_1', 'allow-once'))
    expect(callFromApp).toHaveBeenLastCalledWith('m1', expect.objectContaining({ approvalId: 'app_1', sessionId: 's_1' }))
    await waitFor(() => {
      const response = postSpy.mock.calls.map((call) => call[0] as { id?: number; result?: { content?: unknown[] } }).find(
        (frame) => frame.id === 6,
      )
      expect(response?.result?.content).toEqual([{ type: 'text', text: 'done' }])
    })
    expect(api.mcp.callToolFromApp).toHaveBeenCalledTimes(2)
  })

  it('an ask scrolls into view and keeps its arguments behind a closed disclosure (R28 revision)', async () => {
    const api = fakeApi()
    const callFromApp = vi.fn(async () => ({ kind: 'pending', approvalId: 'app_1', options: ['allow-once', 'deny'] } as const))
    ;(api.mcp as { callToolFromApp: unknown }).callToolFromApp = callFromApp
    const ApiHarness = harnessWith(api)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_11" autoOpen />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    const win = iframe.contentWindow
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await tick()
    await postFromFrame(win, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'split', arguments: { plan: { source: 'a.xlsx' } } } })
    const bar = await waitFor(() => {
      const found = container.querySelector<HTMLElement>('[data-part="mcp-app-confirm"]')
      expect(found).not.toBeNull()
      return found as HTMLElement
    })
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' }))
    expect(scrollIntoView.mock.contexts).toContain(bar)
    // The arguments stay in the DOM for reading, but closed: the buttons follow the tool name.
    const args = container.querySelector<HTMLDetailsElement>('[data-part="mcp-app-confirm-args"]')
    expect(args?.tagName).toBe('DETAILS')
    expect(args?.open).toBe(false)
    expect(args?.textContent).toContain('source')
    expect(args?.querySelector('summary')?.textContent).toBe('参数')
    expect(args?.nextElementSibling?.querySelector('[data-part="mcp-app-confirm-allow"]')).not.toBeNull()
  })
})
