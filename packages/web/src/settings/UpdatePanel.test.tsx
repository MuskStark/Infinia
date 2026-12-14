/*
 * F4.10 update panel: the four UI states (S-14「检查更新四态」) projected from
 * GET /updates — idle (未检查/已是最新), checking, ready/downloading (新版本 +
 * progress), failed — plus the install button that only exists on hosts whose
 * Platform reports the `updates` capability (hidden in the browser, R28).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform, type FakePlatformOptions } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import type { UpdateStatus } from '@infinia/v2-protocol'
import { UpdatePanel } from './UpdatePanel.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const CURRENT_VERSION = '1.2.0'

function renderPanel(updateStatus: UpdateStatus, platformOpts: FakePlatformOptions = {}): {
  requests: RecordedRequest[]
} {
  const record: RecordedRequest[] = []
  const doc: SettingsDocument = {
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    // specs/projects R9 (card P1): the new settings group.
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client: {},
    system: { dataDir: '/data', version: CURRENT_VERSION },
  }
  const { api } = createFakeApi((request) => {
    record.push(request)
    if (request.url.pathname === '/api/v1/updates' && request.method === 'GET') {
      return jsonResponse(200, updateStatus)
    }
    if (request.url.pathname === '/api/v1/updates/install' && request.method === 'POST') {
      return jsonResponse(202, updateStatus)
    }
    return jsonResponse(200, doc)
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <PlatformProvider platform={createFakePlatform(platformOpts)}>
          <ApiProvider api={api}>
            <UpdatePanel />
          </ApiProvider>
        </PlatformProvider>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record }
}

describe('UpdatePanel (F4.10) four states', () => {
  it('idle: 未检查/已是最新, no install button anywhere', async () => {
    renderPanel({ currentVersion: CURRENT_VERSION, status: 'idle' })
    expect(await screen.findByText('当前已是最新版本。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '检查更新' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '下载并重启安装' })).toBeNull()
  })

  it('checking: 检查中 while GET /updates says checking', async () => {
    renderPanel({ currentVersion: CURRENT_VERSION, status: 'checking' })
    expect(await screen.findByText('正在检查更新…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '下载并重启安装' })).toBeNull()
  })

  it('ready: 新版本可用; downloading progress renders; install POSTs only on desktop', async () => {
    const { requests } = renderPanel(
      { currentVersion: CURRENT_VERSION, status: 'downloading', latestVersion: '1.3.0', progress: 42 },
      { updates: true },
    )
    expect(await screen.findByText('新版本 1.3.0 可用。')).toBeTruthy()
    const bar = screen.getByRole('progressbar')
    expect(bar.getAttribute('aria-valuenow')).toBe('42')
    fireEvent.click(screen.getByRole('button', { name: '下载并重启安装' }))
    await waitFor(() => {
      expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/updates/install')).toBe(true)
    })
  })

  it('ready (terminal): install button appears with the updates capability', async () => {
    renderPanel({ currentVersion: CURRENT_VERSION, status: 'ready', latestVersion: '1.3.0' }, { updates: true })
    expect(await screen.findByText('新版本 1.3.0 可用。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '下载并重启安装' })).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('failed: 失败 state with a way back to checking', async () => {
    renderPanel({ currentVersion: CURRENT_VERSION, status: 'failed' })
    expect(await screen.findByText('检查或下载更新失败。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '检查更新' })).toBeTruthy()
  })

  it('browser host (updates capability false) hides the install button even when ready', async () => {
    renderPanel({ currentVersion: CURRENT_VERSION, status: 'ready', latestVersion: '1.3.0' })
    expect(await screen.findByText('新版本 1.3.0 可用。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '下载并重启安装' })).toBeNull()
  })

  it('an available developer preview announces itself as one (specs/desktop 2026-12-14)', async () => {
    renderPanel({ currentVersion: CURRENT_VERSION, status: 'available', latestVersion: '0.2.0-preview.1', downloadUrl: 'https://x/0.2.0-preview.1/a.zip' })
    expect(await screen.findByText(/开发者预览 0\.2\.0-preview\.1 已发布/)).toBeTruthy()
    expect(screen.queryByText(/^新版本 0\.2\.0-preview\.1/)).toBeNull()
    expect(screen.getByRole('button', { name: '下载新版本' })).toBeTruthy()
  })

  it('a ready developer preview is worded as a preview; a stable update is not', async () => {
    renderPanel({ currentVersion: CURRENT_VERSION, status: 'ready', latestVersion: '0.2.0-preview.2' }, { updates: true })
    expect(await screen.findByText('开发者预览 0.2.0-preview.2 可用。')).toBeTruthy()
  })
})
