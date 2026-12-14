// F7.3: the update panel reflects the desktop `platform:updateState` push —
// the push (host updater truth) overlays the poll result, progress included.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { UpdatePanel } from './UpdatePanel.js'
import { handleUpdateState, resetUpdatePush } from '../desktop/updatePush.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  resetUpdatePush()
})

describe('UpdatePanel desktop push overlay (F7.3)', () => {
  it('renders the pushed status and progress even when the poll says idle', async () => {
    handleUpdateState({
      currentVersion: '1.2.0',
      status: 'downloading',
      latestVersion: '1.3.0',
      progress: 55,
    })
    const doc: SettingsDocument = {
      appearance: { theme: 'system', language: 'zh', fontSize: 14 },
      chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
      memory: DEFAULT_MEMORY_SETTINGS,
      // specs/projects R9 (card P1): the new settings group.
      projects: { lastProjectId: null },
      budget: DEFAULT_BUDGET_SETTINGS,
      context: DEFAULT_CONTEXT_SETTINGS,
      client: {},
      system: { dataDir: '/data', version: '1.2.0' },
    }
    const { api } = createFakeApi((request) => {
      if (request.url.pathname === '/api/v1/updates') {
        return jsonResponse(200, { currentVersion: '1.2.0', status: 'idle' })
      }
      return jsonResponse(200, doc)
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <PlatformProvider platform={createFakePlatform({ desktop: true, updates: true })}>
            <ApiProvider api={api}>
              <UpdatePanel />
            </ApiProvider>
          </PlatformProvider>
        </ToastHost>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('新版本 1.3.0 可用。')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('55')
  })

  it('falls back to the poll when no push has arrived (browser behaviour unchanged)', async () => {
    resetUpdatePush()
    const doc: SettingsDocument = {
      appearance: { theme: 'system', language: 'zh', fontSize: 14 },
      chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
      memory: DEFAULT_MEMORY_SETTINGS,
      // specs/projects R9 (card P1): the new settings group.
      projects: { lastProjectId: null },
      budget: DEFAULT_BUDGET_SETTINGS,
      context: DEFAULT_CONTEXT_SETTINGS,
      client: {},
      system: { dataDir: '/data', version: '1.2.0' },
    }
    const { api } = createFakeApi((request) => {
      if (request.url.pathname === '/api/v1/updates') {
        return jsonResponse(200, { currentVersion: '1.2.0', status: 'checking' })
      }
      return jsonResponse(200, doc)
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>
              <UpdatePanel />
            </ApiProvider>
          </PlatformProvider>
        </ToastHost>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('正在检查更新…')).toBeTruthy()
  })

  // 〔2026-12-13 补 · 发布卡〕 the honest unsigned path: the push says
  // `available` — the panel shows the version, the release notes and a
  // Download button that opens the release asset outside the app. No
  // install button and no auto-install ever starts.
  it('renders the available state with notes and a manual Download button', async () => {
    handleUpdateState({
      currentVersion: '1.2.0',
      status: 'available',
      latestVersion: '1.3.0',
      notes: 'Features and fixes.',
      downloadUrl: 'https://www.infinia.fyi/downloads/1.3.0/Infinia-1.3.0-universal-mac.zip',
    })
    const { api } = createFakeApi((request) => {
      if (request.url.pathname === '/api/v1/updates') {
        return jsonResponse(200, { currentVersion: '1.2.0', status: 'idle' })
      }
      return jsonResponse(200, {
        appearance: { theme: 'system', language: 'zh', fontSize: 14 },
        chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
        memory: DEFAULT_MEMORY_SETTINGS,
        projects: { lastProjectId: null },
        budget: DEFAULT_BUDGET_SETTINGS,
        context: DEFAULT_CONTEXT_SETTINGS,
        client: {},
        system: { dataDir: '/data', version: '1.2.0' },
      } as SettingsDocument)
    })
    const platform = createFakePlatform({ desktop: true, updates: true })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <PlatformProvider platform={platform}>
            <ApiProvider api={api}>
              <UpdatePanel />
            </ApiProvider>
          </PlatformProvider>
        </ToastHost>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('新版本 1.3.0 已发布——当前构建无法自动更新，请手动下载并安装新版本。')).toBeTruthy()
    expect(screen.getByText('Features and fixes.')).toBeTruthy()
    const button = screen.getByRole('button', { name: '下载新版本' })
    button.click()
    await Promise.resolve()
    expect(platform.openExternal).toHaveBeenCalledWith('https://www.infinia.fyi/downloads/1.3.0/Infinia-1.3.0-universal-mac.zip')
    expect(screen.queryByRole('button', { name: '下载并重启安装' })).toBeNull()
  })
})
