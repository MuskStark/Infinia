// Web search settings page (specs/web/SPEC.md R33 as revised by R149;
// specs/settings R34): the real configuration page — a SearXNG base URL and
// the enable toggle persisting `client.webSearch` through the wholesale
// client PATCH, with the value shown again after re-entry (stateful server).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { WebSearchPage } from './WebSearchPage.js'

beforeAll(async () => {
  await initI18n()
})

let doc: SettingsDocument

function baseDoc(): SettingsDocument {
  return {
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client: {},
    system: { dataDir: '/data', version: '1.2.0' },
  }
}

beforeEach(() => {
  doc = baseDoc()
})

afterEach(cleanup)

function renderPage(): { requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = []
  const { api } = createFakeApi((request) => {
    requests.push(request)
    if (request.url.pathname === '/api/v1/settings') {
      if (request.method === 'PATCH') {
        const body = JSON.parse(request.bodyText ?? '{}') as Partial<SettingsDocument>
        if (body.client !== undefined) doc = { ...doc, client: { ...doc.client, ...body.client } }
      }
      return jsonResponse(200, doc)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform({ desktop: false })}>
            <ApiProvider api={api}>
              <WebSearchPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests }
}

describe('WebSearchPage (specs/settings R34, specs/web R149)', () => {
  it('renders the SearXNG form: base URL, enable switch, provider description', async () => {
    renderPage()
    // R87: no in-page heading — the nav carries the 联网搜索 label.
    expect(screen.queryByRole('heading', { name: '联网搜索' })).toBeNull()
    expect(screen.getByLabelText('SearXNG 地址')).toBeTruthy()
    expect(screen.getByRole('switch', { name: '启用联网搜索' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(/配置一个 SearXNG 实例/)).toBeTruthy()
  })

  it('persists the base URL on blur and shows the saved value after re-entry', async () => {
    renderPage()
    const input = screen.getByLabelText('SearXNG 地址') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'http://searx.lan:8080' } })
    fireEvent.blur(input)
    await waitFor(() => {
      expect(doc.client['webSearch']).toEqual({ baseUrl: 'http://searx.lan:8080', enabled: true })
    })
    expect(screen.getByText('联网搜索设置已保存。')).toBeTruthy()
    cleanup()
    renderPage()
    await waitFor(() => {
      expect((screen.getByLabelText('SearXNG 地址') as HTMLInputElement).value).toBe('http://searx.lan:8080')
    })
  })

  it('rejects a non-http(s) draft without a request', async () => {
    renderPage()
    const input = screen.getByLabelText('SearXNG 地址') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'not-a-url' } })
    fireEvent.blur(input)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(doc.client['webSearch']).toBeUndefined()
    expect(screen.queryByText('联网搜索设置已保存。')).toBeNull()
  })

  it('toggles 启用 with an immediate PATCH and persists the off state', async () => {
    doc = { ...doc, client: { webSearch: { baseUrl: 'http://searx.lan:8080', enabled: true } } }
    renderPage()
    // Wait for the stored config to land before toggling.
    await waitFor(() => {
      expect((screen.getByLabelText('SearXNG 地址') as HTMLInputElement).value).toBe('http://searx.lan:8080')
    })
    fireEvent.click(screen.getByRole('switch', { name: '启用联网搜索' }))
    await waitFor(() => {
      expect(doc.client['webSearch']).toEqual({ baseUrl: 'http://searx.lan:8080', enabled: false })
    })
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: '启用联网搜索' }).getAttribute('aria-checked')).toBe('false')
    })
  })
})
