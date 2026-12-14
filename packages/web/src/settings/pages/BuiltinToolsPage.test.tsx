/*
 * R90 acceptance (card U8): the 内置工具 page replaces the placeholder with
 * Cherry's two-column built-in-tools layout hosting this repo's real tool
 * pages — the sub-nav column (权限 / 网络搜索), the default selection, the
 * hosted PermissionsPage content (sandbox table, rules path, hooks path)
 * and the WebSearchPage switch. No in-page h1 is added by the host page.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FakeApi, type RecordedRequest } from '../../test/chatHarness.js'
import { createFakePlatform, type FakePlatform } from '../../test/fakePlatform.js'
import { initI18n } from '../../i18n/index.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { BuiltinToolsPage } from './BuiltinToolsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const DOC: SettingsDocument = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: {},
  memory: DEFAULT_MEMORY_SETTINGS,
  // specs/projects R9 (card P1): the new settings group.
  projects: { lastProjectId: null },
  budget: DEFAULT_BUDGET_SETTINGS,
  context: DEFAULT_CONTEXT_SETTINGS,
  system: { dataDir: '/data', version: '1.2.0' },
}

function renderPage(): { platform: FakePlatform; fake: FakeApi } {
  const platform = createFakePlatform({ desktop: false })
  const fake = createFakeApi((request: RecordedRequest) => {
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/settings') {
      return jsonResponse(200, DOC)
    }
    if (request.method === 'GET' && pathname === '/api/v1/workspace') {
      return jsonResponse(200, { rootPath: '/home/me/proj', name: 'proj' })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  const queryClient = new QueryClient()
  render(
    <QueryClientProvider client={queryClient}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={platform}>
            <ApiProvider api={fake.api}>
              <BuiltinToolsPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { platform, fake }
}

describe('BuiltinToolsPage (specs/web R90)', () => {
  it('renders the sub-nav column with both tools and defaults to 权限', async () => {
    renderPage()
    expect(document.querySelector('[data-page="settings-builtinTools"]')).not.toBeNull()
    expect(document.querySelector('[data-part="builtin-tools-nav"]')?.textContent).toContain('内置工具')
    const items = document.querySelectorAll('[data-part="builtin-tool-item"]')
    expect(items).toHaveLength(2)
    expect(items[0]?.getAttribute('data-tool')).toBe('permissions')
    expect(items[0]?.getAttribute('aria-current')).toBe('page')
    expect(items[1]?.getAttribute('data-tool')).toBe('webSearch')
    expect(items[1]?.getAttribute('aria-current')).toBeNull()

    // The hosted permissions content arrives once the queries resolve.
    await waitFor(() => {
      expect(document.querySelector('[data-part="sandbox-table"]')).not.toBeNull()
    })
    expect(await screen.findByText('/home/me/proj/.infinia/permissions.json')).toBeTruthy()
    expect(await screen.findByText('/data/hooks.json')).toBeTruthy()
  })

  it('adds no in-page h1 of its own and switches to the web-search pane', async () => {
    renderPage()
    await screen.findByText('内置工具')
    // The host page renders no section heading itself; the permissions pane
    // keeps its own R32 markup untouched.
    expect(screen.queryByRole('heading', { name: '内置工具' })).toBeNull()

    fireEvent.click(document.querySelector('[data-part="builtin-tool-item"][data-tool="webSearch"]')!)
    // R128 ② (E246): the pane is a plain host; the page it holds is the one
    // content column, marked with the selected tool on the pane.
    expect(document.querySelector('[data-part="builtin-tool-pane"][data-tool="webSearch"]')).not.toBeNull()
    expect(document.querySelectorAll('[data-page="settings-builtinTools"] [data-part="settings-column"]')).toHaveLength(1)
    expect(document.querySelector('[data-part="settings-column"]')?.getAttribute('data-page')).toBe('settings-websearch')
    expect(items()[0]?.getAttribute('aria-current')).toBeNull()
    expect(items()[1]?.getAttribute('aria-current')).toBe('page')
    // R149 〔2026-12-13 补〕: the webSearch pane hosts the real configuration
    // page (specs/settings R34) — the base URL field, not the retired empty
    // state copy.
    expect(document.querySelector('[data-part="websearch-base-url"]')).not.toBeNull()
    // Back to permissions restores the hosted sandbox content.
    fireEvent.click(document.querySelector('[data-part="builtin-tool-item"][data-tool="permissions"]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-part="sandbox-table"]')).not.toBeNull()
    })
  })
})

/** The sub-nav items, re-queried after renders. */
function items(): NodeListOf<Element> {
  return document.querySelectorAll('[data-part="builtin-tool-item"]')
}
