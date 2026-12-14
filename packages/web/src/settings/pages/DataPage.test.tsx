/*
 * 数据 page (card U7, specs/web/SPEC.md R92; supersedes the F4.9 split-page
 * tests; 2026-12-13 修订 · specs/web R92 修订): the Cherry submenu with eight
 * real entries, the wired 数据目录 panel (no disabled rows left), the
 * data-directory move recorded for the next boot (specs/settings R42), the
 * desktop-only open buttons, and the cloud/import panels.
 * The 复制路径 button was removed with the rewrite (Cherry has no such
 * control) and the old heading assertions went with the h1 (card U5).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../test/chatHarness.js'
import { createFakePlatform } from '../../test/fakePlatform.js'
import { initI18n } from '../../i18n/index.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { DataPage } from './DataPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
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
  system: { dataDir: '/data', version: '1.2.0' },
}

async function renderWith(platform: ReturnType<typeof createFakePlatform>): Promise<{ requests: RecordedRequest[] }> {
  return { requests: renderPage({ platform }).requests }
}

function renderPage(
  opts: Parameters<typeof createFakePlatform>[0] & { platform?: ReturnType<typeof createFakePlatform> } = {},
): {
  requests: RecordedRequest[]
  platform: ReturnType<typeof createFakePlatform>
} {
  const record: RecordedRequest[] = []
  // Stateful fake: PATCH merges into the client group so a refetch shows the
  // saved values (the real server persists them).
  const client: Record<string, unknown> = {}
  const ext: Record<string, unknown> = {}
  let directoryState = opts.directory === undefined
    ? { pending: null as string | null, error: 'disk full' as string | null }
    : { pending: null as string | null, error: null as string | null }
  const { api } = createFakeApi((request) => {
    record.push(request)
    if (request.method === 'PATCH' && request.url.pathname === '/api/v1/settings') {
      const body = JSON.parse(request.bodyText ?? '{}') as Record<string, unknown>
      Object.assign(client, (body.client ?? {}) as Record<string, unknown>)
      if (typeof body['ext.data'] === 'object') ext['ext.data'] = body['ext.data']
    }
    if (request.method === 'GET' && request.url.pathname === '/api/v1/data/directory') {
      return jsonResponse(200, directoryState)
    }
    if (request.method === 'POST' && request.url.pathname === '/api/v1/data/directory') {
      directoryState = { pending: (JSON.parse(request.bodyText ?? '{}') as { directory: string }).directory, error: null }
      return jsonResponse(200, { restartRequired: true })
    }
    if (request.method === 'GET' && request.url.pathname === '/api/v1/data/targets') {
      return jsonResponse(200, { items: [] })
    }
    if (request.method === 'POST' && request.url.pathname === '/api/v1/data/backup') {
      return jsonResponse(200, { file: 'infinia-backup-x.zip', bytes: 10 })
    }
    return jsonResponse(200, { ...DOC, client: { ...client }, ...ext })
  })
  const platform = opts.platform ?? createFakePlatform(opts)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={platform}>
            <ApiProvider api={api}>
              <DataPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record, platform }
}

describe('DataPage (card U7, R92)', () => {
  it('renders the pane beside the submenu as exactly one content column (R128 ②, E246)', async () => {
    renderPage()
    await screen.findByText('/data')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the submenu with the 数据目录 panel and no disabled control (R92 修订)', async () => {
    const { requests } = renderPage()
    // Eight entries, every one with a real panel; the deferred targets are gone.
    expect(await screen.findByText('/data')).toBeTruthy()
    const items = document.querySelectorAll('[data-part="data-submenu-item"]')
    expect(Array.from(items).map((item) => item.getAttribute('data-panel'))).toEqual([
      'data',
      'localBackup',
      'webdav',
      'nutstore',
      'importSettings',
      'exportMenu',
      'markdownExport',
      'obsidian',
    ])
    for (const id of ['data-backup-button', 'data-restore-button', 'data-clear-cache-button', 'data-reset-button']) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(false)
    }
    expect((screen.getByTestId('data-log-retention-select') as HTMLButtonElement).disabled).toBe(false)
    const lean = screen.getByRole('switch', { name: '精简备份' })
    expect(lean.hasAttribute('disabled')).toBe(false)
    expect(lean.getAttribute('aria-checked')).toBe('false')
    // This product has no telemetry: the card is removed, not disabled.
    expect(screen.queryByText('匿名发送错误报告和数据统计')).toBeNull()
    // R72: the usage half lives on its own page — no usage fetch.
    expect(requests.some((r) => r.url.pathname === '/api/v1/usage')).toBe(false)
  })

  it('精简备份 and 日志保留期 save into the ext.data group (R41)', async () => {
    const { requests } = renderPage()
    await screen.findByText('/data')
    fireEvent.click(screen.getByRole('switch', { name: '精简备份' }))
    await waitFor(() => {
      const patch = requests.find((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(JSON.parse(patch!.bodyText ?? '{}')['ext.data']).toMatchObject({ leanBackup: true })
    })
    fireEvent.click(screen.getByTestId('data-log-retention-select'))
    fireEvent.click(await screen.findByRole('option', { name: '90 天' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      // The whole group goes back merged: the lean flag survives the change.
      expect(JSON.parse(patches.at(-1)!.bodyText ?? '{}')['ext.data']).toMatchObject({ leanBackup: true, logRetentionDays: 90 })
    })
    expect((screen.getByRole('switch', { name: '精简备份' })).getAttribute('aria-checked')).toBe('true')
  })

  it('备份 on desktop backs up into the picked directory', async () => {
    const { requests } = renderPage({ desktop: true, directory: '/backups' })
    await screen.findByText('/data')
    fireEvent.click(screen.getByTestId('data-backup-button'))
    await waitFor(() => {
      const call = requests.find((r) => r.method === 'POST' && r.url.pathname === '/api/v1/data/backup')
      expect(JSON.parse(call!.bodyText ?? '{}')).toEqual({ directory: '/backups' })
    })
  })

  it('desktop 打开目录/打开日志 reveal the folders through Platform', async () => {
    const { platform } = renderPage({ desktop: true })
    await screen.findByText('/data')
    fireEvent.click(screen.getByTestId('data-dir-open'))
    await waitFor(() => {
      expect(platform.revealInFolder).toHaveBeenCalledWith('/data')
    })
    fireEvent.click(screen.getByTestId('data-logs-open'))
    await waitFor(() => {
      expect(platform.revealInFolder).toHaveBeenCalledWith('/data/logs')
    })
  })

  it('hides the open buttons in the browser but still shows the paths', async () => {
    renderPage()
    await screen.findByText('/data')
    expect(screen.queryByTestId('data-dir-open')).toBeNull()
    expect(screen.queryByTestId('data-logs-open')).toBeNull()
    expect(screen.getByText('/data/logs')).toBeTruthy()
  })

  it('修改目录 requires the confirm dialog, then records the move for the next boot (R42)', async () => {
    const platform = createFakePlatform({ desktop: true, directory: '/data/new-place' })
    const { requests } = await renderWith(platform)
    await screen.findByText('/data')
    fireEvent.click(screen.getByTestId('data-dir-change'))
    // The confirm dialog names the target directory before anything is recorded.
    expect(await screen.findByText(/\/data\/new-place/)).toBeTruthy()
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '更改目录' }))
    await waitFor(() => {
      const call = requests.find((r) => r.method === 'POST' && r.url.pathname === '/api/v1/data/directory')
      expect(JSON.parse(call!.bodyText ?? '{}')).toEqual({ directory: '/data/new-place' })
    })
    // The pending line names the target and offers the restart that applies it.
    expect(await screen.findByText(/下次启动时迁移/)).toBeTruthy()
    fireEvent.click(screen.getByTestId('data-dir-restart'))
    await waitFor(() => {
      expect(platform.restartBackend).toHaveBeenCalledTimes(1)
    })
  })

  it('cancelling the confirm dialog records nothing', async () => {
    const { requests } = renderPage({ desktop: true, directory: '/data/new-place' })
    await screen.findByText('/data')
    fireEvent.click(screen.getByTestId('data-dir-change'))
    await screen.findByText(/\/data\/new-place/)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '更改目录' })).toBeNull()
    })
    expect(requests.filter((r) => r.method === 'POST' && r.url.pathname === '/api/v1/data/directory')).toHaveLength(0)
  })

  it('a failed move is shown with its reason', async () => {
    renderPage()
    await screen.findByText('/data')
    expect(await screen.findByText(/上次迁移失败/)).toBeTruthy()
  })

  it('every submenu entry renders its real panel (WebDAV here), none a placeholder', async () => {
    renderPage()
    await screen.findByText('/data')
    fireEvent.click(screen.getByRole('button', { name: 'WebDAV' }))
    expect(await screen.findByTestId('data-cloud-panel-webdav')).toBeTruthy()
    expect(screen.queryByTestId('data-placeholder-panel')).toBeNull()
    expect(screen.queryByText('此功能尚未提供')).toBeNull()
    // Not configured yet: the test/backup/restore actions wait for the config.
    expect((screen.getByTestId('data-cloud-test-webdav') as HTMLButtonElement).disabled).toBe(true)
    // Selecting it keeps the panel and the submenu active state.
    expect(screen.getByRole('button', { name: 'WebDAV' }).getAttribute('aria-current')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Markdown 导出' }))
    expect(await screen.findByTestId('data-markdown-panel')).toBeTruthy()
  })
})
