/*
 * Permissions & sandbox settings page (specs/web/SPEC.md R32, card W9): the
 * 权限与沙箱 section's real page. It renders the read-only three-level
 * sandbox explanation table (labels shared with the chat sandbox picker —
 * the picker itself lives on the 默认模型 page, R28), the rules-file path
 * with a copy affordance (no permissions HTTP route exists yet), the hooks
 * file path under the data dir, and deliberately no approval-policy section
 * (no persisted app-level policy exists).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type FakeApi, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform, type FakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { PermissionsPage } from './PermissionsPage.js'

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

interface RenderOptions {
  /** Workspace binding served by the fake api (undefined = bound). */
  rootPath?: string | null
  desktop?: boolean
}

function renderPage(options: RenderOptions = {}): { platform: FakePlatform; fake: FakeApi } {
  const rootPath = options.rootPath === undefined ? '/home/me/proj' : options.rootPath
  const platform = createFakePlatform({ desktop: options.desktop ?? false })
  const fake = createFakeApi((request: RecordedRequest) => {
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/settings') {
      return jsonResponse(200, DOC)
    }
    if (request.method === 'GET' && pathname === '/api/v1/workspace') {
      return jsonResponse(200, { rootPath, name: rootPath === null ? null : 'proj' })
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
              <PermissionsPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { platform, fake }
}

/** The rules path renders once the workspace binding has arrived. */
async function waitRulesPath(): Promise<HTMLElement> {
  return await screen.findByText('/home/me/proj/.infinia/permissions.json')
}

describe('PermissionsPage (specs/web R32)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', async () => {
    renderPage()
    await waitRulesPath()
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the three-level sandbox explanation table with the picker labels', async () => {
    renderPage()
    await waitFor(() => {
      expect(document.querySelector('[data-part="sandbox-table"]')).not.toBeNull()
    })
    const rows = document.querySelectorAll('[data-part="sandbox-table"] [data-sandbox-level]')
    expect(rows).toHaveLength(3)
    const labels = [...rows].map((row) => row.getAttribute('data-sandbox-level'))
    expect(labels).toEqual(['read-only', 'workspace-write', 'full-access'])
    expect(screen.getByText('只读')).toBeTruthy()
    expect(screen.getByText('工作区可写')).toBeTruthy()
    expect(screen.getByText('完全访问')).toBeTruthy()
  })

  it('renders no sandbox picker control — the default level is edited on the 默认模型 page', async () => {
    renderPage()
    await waitRulesPath()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByRole('menuitemradio')).toBeNull()
    // The current default is shown read-only, with the pointer to its page.
    expect(screen.getByText('当前默认：工作区可写')).toBeTruthy()
  })

  it('renders the rules file path from the workspace binding and copies it', async () => {
    const { platform } = renderPage()
    await waitRulesPath()
    fireEvent.click(screen.getByRole('button', { name: '复制路径' }))
    await waitFor(() => {
      expect(platform.copyText).toHaveBeenCalledWith('/home/me/proj/.infinia/permissions.json')
    })
    expect(await screen.findByText('已复制')).toBeTruthy()
  })

  it('falls back to the relative rules path while no workspace is bound', async () => {
    renderPage({ rootPath: null })
    expect(await screen.findByText('.infinia/permissions.json')).toBeTruthy()
  })

  it('shows the hooks file under the data directory', async () => {
    renderPage()
    await waitRulesPath()
    expect(screen.getByText('/data/hooks.json')).toBeTruthy()
  })

  it('renders no approval-policy section while no app-level policy is persisted', async () => {
    renderPage()
    await waitRulesPath()
    expect(screen.queryByText('审批策略')).toBeNull()
  })

  it('hides the open-folder affordance in the browser form factor', async () => {
    renderPage({ desktop: false })
    await waitRulesPath()
    expect(screen.queryByRole('button', { name: '打开所在文件夹' })).toBeNull()
  })
})
