// Card R6.7 §2 acceptance (specs/mcp R24–R27, E19/E20/E28): the App card
// open/mount machine — viewport-gated open, the exact iframe sandbox
// attributes, the post-handshake tool-input/tool-result pair for call cards
// (and nothing for launchers), height clamping, failure states and the
// handshake timeout with its never-re-sent tool call.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpResourceReadResult } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { AppCard } from './AppCard.js'
import {
  actFlush,
  cleanupAppCardTests,
  fakeApi,
  harnessWith,
  iframeOf,
  installFakeIntersectionObserver,
  postFromFrame,
  tick,
  triggeredObserver,
} from './AppCardTestSupport.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(installFakeIntersectionObserver)

afterEach(cleanupAppCardTests)

describe('AppCard open and mount (E19)', () => {
  it('stays closed — and makes no request — until it enters the viewport', async () => {
    const api = fakeApi()
    const ApiHarness = harnessWith(api)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_1" />
      </ApiHarness>,
    )
    expect(container.querySelector('[data-part="mcp-app-frame"]')).toBeNull()
    await tick()
    expect(api.mcp.readResource).not.toHaveBeenCalled()
    triggeredObserver()?.trigger(true)
    await waitFor(() => expect(api.mcp.readResource).toHaveBeenCalledTimes(1))
  })

  it('mounts the sandboxed iframe with the injected CSP and 180px height (E19)', async () => {
    const ApiHarness = harnessWith(null)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_2" autoOpen />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-forms')
    expect(iframe.hasAttribute('allow')).toBe(false)
    expect(iframe.getAttribute('title')).toBe('wizard')
    expect(iframe.style.height).toBe('180px')
    // The reported height is the viewport's, not the bordered box's (R25 revision of 2026-12-11).
    expect(iframe.className.split(/\s+/)).toContain('box-content')
    const srcdoc = iframe.getAttribute('srcdoc') ?? ''
    expect(srcdoc.startsWith('<html><head><meta http-equiv="Content-Security-Policy" content="default-src')).toBe(true)
    expect(srcdoc).toContain("connect-src 'none'")
  })

  it('after the handshake a call card receives tool-input then tool-result (E19)', async () => {
    const ApiHarness = harnessWith(null)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_3" autoOpen input={{ path: 'w.xlsx' }} result={{ sheets: [] }} />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    const win = iframe.contentWindow
    const postSpy = vi.spyOn(win as Window, 'postMessage')
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await waitFor(() => {
      const methods = postSpy.mock.calls.map((call) => (call[0] as { method?: string }).method)
      expect(methods).toContain('ui/notifications/tool-input')
      expect(methods).toContain('ui/notifications/tool-result')
    })
    const inputFrame = postSpy.mock.calls.map((call) => call[0] as { method?: string; params?: { arguments?: unknown } }).find(
      (frame) => frame.method === 'ui/notifications/tool-input',
    )
    expect(inputFrame?.params?.arguments).toEqual({ path: 'w.xlsx' })
    const resultFrame = postSpy.mock.calls.map((call) => call[0] as { method?: string; params?: { structuredContent?: unknown; isError?: boolean } }).find(
      (frame) => frame.method === 'ui/notifications/tool-result',
    )
    expect(resultFrame?.params?.structuredContent).toEqual({ sheets: [] })
    expect(resultFrame?.params?.isError).toBe(false)
  })

  it('a launcher card (no input) sends neither tool-input nor tool-result (E30)', async () => {
    const ApiHarness = harnessWith(null)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" autoOpen />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    const win = iframe.contentWindow
    const postSpy = vi.spyOn(win as Window, 'postMessage')
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await tick()
    const methods = postSpy.mock.calls.map((call) => (call[0] as { method?: string }).method)
    expect(methods).not.toContain('ui/notifications/tool-input')
    expect(methods).not.toContain('ui/notifications/tool-result')
  })

  it('sizes follow size-changed notifications clamped to [80, 640]', async () => {
    const ApiHarness = harnessWith(null)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_4" autoOpen input={{}} />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    const win = iframe.contentWindow
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 1000 } })
    await waitFor(() => expect(iframeOf(container).style.height).toBe('640px'))
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 20 } })
    await waitFor(() => expect(iframeOf(container).style.height).toBe('80px'))
  })

  // specs/qrsync R17: the tools page raises the ceiling so a resident App may
  // fill the stage; the chat clamp itself stays [80, 640] (the test above).
  it('maxHeightPx raises the ceiling; 80 keeps the floor', async () => {
    const ApiHarness = harnessWith(null)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_9" autoOpen input={{}} maxHeightPx={900} />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    const win = iframe.contentWindow
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 1000 } })
    await waitFor(() => expect(iframeOf(container).style.height).toBe('900px'))
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 20 } })
    await waitFor(() => expect(iframeOf(container).style.height).toBe('80px'))
  })
})

describe('AppCard failure paths (E20/E28)', () => {
  it('a failed resource read shows the failure line and retry never re-sends the tool call', async () => {
    const api = fakeApi({ readResource: vi.fn(async () => Promise.reject<McpResourceReadResult>(new Error('MCP_NOT_CONNECTED'))) })
    const ApiHarness = harnessWith(api)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_5" autoOpen input={{ path: 'w.xlsx' }} />
      </ApiHarness>,
    )
    await tick()
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-error"]')).toBeTruthy())
    expect(container.querySelector('[data-part="mcp-app-frame"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(api.mcp.readResource).toHaveBeenCalledTimes(2))
    // The original tool call is never re-sent on retry (E20/E28).
    expect(api.mcp.callToolFromApp).not.toHaveBeenCalled()
  })

  it('a 15s handshake timeout shows the failure state; retry re-reads the resource', async () => {
    // Fake timers: RTL's waitFor needs real ones, so flush microtasks by hand.
    vi.useFakeTimers()
    try {
      const api = fakeApi()
      const ApiHarness = harnessWith(api)
      const { container } = render(
        <ApiHarness>
          <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_6" autoOpen />
        </ApiHarness>,
      )
      await actFlush()
      expect(container.querySelector('[data-part="mcp-app-frame"]')).not.toBeNull()
      act(() => {
        vi.advanceTimersByTime(15000)
      })
      expect(container.querySelector('[data-part="mcp-app-error"]')).not.toBeNull()
      expect(container.querySelector('[data-part="mcp-app-frame"]')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
      await actFlush()
      await actFlush()
      expect(api.mcp.readResource).toHaveBeenCalledTimes(2)
      // The original tool call is never re-sent on retry (E20/E28).
      expect(api.mcp.callToolFromApp).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('AppCard self-navigation teardown (specs/mcp R26 补 〔2026-12-29 补 · 安全审查〕)', () => {
  it('a load after the mounted document tears the bridge down and ends every host push', async () => {
    const api = fakeApi()
    const ApiHarness = harnessWith(api)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_10" autoOpen input={{ path: 'w.xlsx' }} result={{ sheets: [] }} />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    // jsdom fires no load for a srcdoc frame: the first one is the mounted
    // document itself (the load the bridge lives on).
    fireEvent.load(iframe)
    const win = iframe.contentWindow
    const postSpy = vi.spyOn(win as Window, 'postMessage')
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-card"]')?.getAttribute('data-state')).toBe('ready'))
    expect(postSpy.mock.calls.map((call) => (call[0] as { method?: string }).method)).toContain('ui/notifications/tool-input')
    // The app navigated itself away or reloaded: the next load disconnects it.
    fireEvent.load(iframe)
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-card"]')?.getAttribute('data-state')).toBe('error'))
    expect(container.querySelector('[data-part="mcp-app-frame"]')).toBeNull()
    // Even a replayed handshake from the now-foreign document gets no data back.
    const callsBefore = postSpy.mock.calls.length
    await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await actFlush()
    const replayed = postSpy.mock.calls.slice(callsBefore).map((call) => (call[0] as { method?: string }).method)
    expect(replayed).not.toContain('ui/notifications/tool-input')
    expect(replayed).not.toContain('ui/notifications/tool-result')
    // The failure state offers the retry of E20/E28: the resource is re-read,
    // the tool call never re-runs.
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(api.mcp.readResource).toHaveBeenCalledTimes(2))
    expect(api.mcp.callToolFromApp).not.toHaveBeenCalled()
  })

  it('the first load event alone never disconnects a healthy handshake', async () => {
    const ApiHarness = harnessWith(null)
    const { container } = render(
      <ApiHarness>
        <AppCard serverId="m1" resourceUri="ui://x/wizard" callId="c_11" autoOpen input={{ path: 'w.xlsx' }} />
      </ApiHarness>,
    )
    await tick()
    const iframe = await waitFor(() => iframeOf(container))
    fireEvent.load(iframe)
    await postFromFrame(iframe.contentWindow, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-card"]')?.getAttribute('data-state')).toBe('ready'))
    expect(container.querySelector('[data-part="mcp-app-frame"]')).not.toBeNull()
  })
})
