/*
 * F4.10 about page: version from GET /health, the AGPL-3.0 statement with its
 * external link (Platform.openExternal), the upstream notices per NOTICE.md
 * (Cherry Studio component library MIT; ported renderer code AGPL-3.0; the
 * Apache-2.0 architecture reference consulted not copied), and the
 * third-party license dialog fed by the carried THIRD-PARTY-NOTICES.md asset
 * — content on 200, 无法加载 on failure.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { AboutPage } from './AboutPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const DOC: SettingsDocument = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  memory: DEFAULT_MEMORY_SETTINGS,
  // specs/projects R9 (card P1): the new settings group.
  projects: { lastProjectId: null },
  budget: DEFAULT_BUDGET_SETTINGS,
  context: DEFAULT_CONTEXT_SETTINGS,
  client: {},
  system: { dataDir: '/data', version: 'ignored' },
}

function renderPage(fetchImpl: typeof fetch = async () => new Response('', { status: 404 }), version = '9.9.9-test'): void {
  vi.stubGlobal('fetch', fetchImpl)
  const { api } = createFakeApi((request) => {
    if (request.url.pathname === '/api/v1/health') {
      return jsonResponse(200, { status: 'ok', version })
    }
    return jsonResponse(200, DOC)
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>
              <AboutPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
}

describe('AboutPage (F4.10)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', async () => {
    renderPage()
    await screen.findByText('版本 9.9.9-test')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('shows the health version, the AGPL statement and the upstream notices', async () => {
    renderPage()
    expect(await screen.findByText('版本 9.9.9-test')).toBeTruthy()
    expect(document.querySelector('[data-part="about-license-text"]')?.textContent).toContain('AGPL-3.0')
    expect(screen.getAllByText(/Cherry Studio 的 packages\/ui，为 MIT 许可/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Apache-2\.0/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/third_party\/port-manifest\.json/).length).toBeGreaterThan(0)
  })

  it('a developer-preview build says so next to the version (specs/desktop 2026-12-14)', async () => {
    renderPage(undefined, '0.1.0-preview.1')
    expect(await screen.findByText('版本 0.1.0-preview.1（开发者预览）')).toBeTruthy()
  })

  it('links the license through Platform.openExternal', async () => {
    const platform = createFakePlatform()
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
    const { api } = createFakeApi((request) => {
      if (request.url.pathname === '/api/v1/health') {
        return jsonResponse(200, { status: 'ok', version: '9.9.9-test' })
      }
      return jsonResponse(200, DOC)
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <PlatformProvider platform={platform}>
              <ApiProvider api={api}>
                <AboutPage />
              </ApiProvider>
            </PlatformProvider>
          </DialogHost>
        </ToastHost>
      </QueryClientProvider>,
    )
    await screen.findByText('版本 9.9.9-test')
    fireEvent.click(screen.getByRole('button', { name: '查看许可证全文' }))
    await waitFor(() => {
      expect(platform.openExternal).toHaveBeenCalledWith('https://www.gnu.org/licenses/agpl-3.0.html')
    })
  })

  it('the third-party dialog lists the carried notices content', async () => {
    renderPage(async () => {
      return new Response('# Third-party notices\n\n| @pkg | 1.0.0 | MIT |', { status: 200 })
    })
    fireEvent.click(await screen.findByRole('button', { name: '查看许可清单' }))
    expect(await screen.findByRole('heading', { name: '第三方许可清单' })).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByText(/@pkg \| 1\.0\.0 \| MIT/)).toBeTruthy()
    })
  })

  it('the third-party dialog shows 无法加载 when the asset fetch fails', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '查看许可清单' }))
    expect(await screen.findByRole('heading', { name: '第三方许可清单' })).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByText('无法加载第三方许可清单。')).toBeTruthy()
    })
  })
})
