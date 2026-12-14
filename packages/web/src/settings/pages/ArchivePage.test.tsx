/*
 * 归档 page (card U7, specs/web/SPEC.md R94): the Cherry archive card with
 * the wired archived-sessions list — rows only under 全部 and the sessions
 * (任务) tab, 恢复 unarchives via PATCH, 彻底删除 confirms and DELETEs; the
 * batch button, empty-trash menu item and the retention select render
 * disabled.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type Session, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, noContentResponse, type RecordedRequest } from '../../test/chatHarness.js'
import { createFakePlatform } from '../../test/fakePlatform.js'
import { initI18n } from '../../i18n/index.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { ArchivePage } from './ArchivePage.js'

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

function makeSession(id: string, title: string, archived: boolean): Session {
  return {
    id,
    title,
    model: 'deepseek-v4-flash',
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    pinned: false,
    archived,
    status: 'idle',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-04T18:30:00.000Z',
    // specs/projects R3 (card P1): the fixture session carries no project.
    projectId: null,
  }
}

/** Stateful fake: the sessions list mutates across refetches. */
function renderPage(initial: Session[]): { requests: RecordedRequest[] } {
  const record: RecordedRequest[] = []
  let items = [...initial]
  const { api } = createFakeApi((request) => {
    record.push(request)
    const { method } = request
    const { pathname } = request.url
    if (method === 'GET' && pathname === '/api/v1/sessions') {
      return jsonResponse(200, { items, nextCursor: null })
    }
    const sessionMatch = /^\/api\/v1\/sessions\/([^/]+)$/.exec(pathname)
    if (sessionMatch !== null && method === 'PATCH') {
      const id = sessionMatch[1]!
      items = items.map((session) =>
        session.id === id ? { ...session, ...JSON.parse(request.bodyText ?? '{}') } : session,
      )
      return jsonResponse(200, items.find((session) => session.id === id))
    }
    if (sessionMatch !== null && method === 'DELETE') {
      items = items.filter((session) => session.id !== sessionMatch[1])
      return noContentResponse()
    }
    return jsonResponse(200, DOC)
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>
              <ArchivePage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record }
}

const ARCHIVED_A = makeSession('s_test_a', '旧调研', true)
const ARCHIVED_B = makeSession('s_test_b', '归档草稿', true)
const LIVE = makeSession('s_test_live', '进行中', false)

describe('ArchivePage (card U7, R94)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', async () => {
    renderPage([])
    await screen.findByTestId('archive-card')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('lists archived sessions only under 全部 and the 任务 tab; other tabs show the empty state', async () => {
    renderPage([ARCHIVED_A, ARCHIVED_B, LIVE])
    // The live session never appears; both archived rows do.
    expect(await screen.findByTestId('archive-row-s_test_a')).toBeTruthy()
    expect(screen.getByTestId('archive-row-s_test_b')).toBeTruthy()
    expect(screen.queryByTestId('archive-row-s_test_live')).toBeNull()
    // Switching to the sessions domain tab (Cherry's 任务) keeps the rows.
    // Radix tabs activate on mousedown (providers/models/tabs.test 口径).
    fireEvent.mouseDown(screen.getByTestId('archive-tab-sessions'))
    expect(await screen.findByTestId('archive-row-s_test_a')).toBeTruthy()
    // An unrelated domain shows the unified empty state.
    fireEvent.mouseDown(screen.getByTestId('archive-tab-files'))
    expect(await screen.findByText('暂无已归档的项目')).toBeTruthy()
    expect(screen.queryByTestId('archive-row-s_test_a')).toBeNull()
  })

  it('恢复 unarchives the session through PATCH and the row disappears', async () => {
    const { requests } = renderPage([ARCHIVED_A, ARCHIVED_B])
    fireEvent.click(await screen.findByTestId('archive-restore-s_test_a'))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/sessions/s_test_a')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')).toEqual({ archived: false })
    })
    await waitFor(() => {
      expect(screen.queryByTestId('archive-row-s_test_a')).toBeNull()
    })
    expect(screen.getByTestId('archive-row-s_test_b')).toBeTruthy()
  })

  it('彻底删除 asks for confirmation, then DELETEs the session', async () => {
    const { requests } = renderPage([ARCHIVED_A, ARCHIVED_B])
    fireEvent.click(await screen.findByTestId('archive-delete-s_test_b'))
    // The dialog names the session before anything is deleted.
    expect(await screen.findByText('永久删除「归档草稿」？')).toBeTruthy()
    expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '彻底删除' }))
    await waitFor(() => {
      expect(requests.filter((r) => r.method === 'DELETE' && r.url.pathname === '/api/v1/sessions/s_test_b')).toHaveLength(1)
    })
    await waitFor(() => {
      expect(screen.queryByTestId('archive-row-s_test_b')).toBeNull()
    })
  })

  // specs/web R94 修订〔2026-12-13 补〕: the three controls are wired.
  it('批量管理, 清空归档 and 自动清理周期 are adjustable and take effect', async () => {
    const { requests } = renderPage([ARCHIVED_A, ARCHIVED_B])
    await screen.findByTestId('archive-row-s_test_a')
    // 批量管理 opens the selection bar; the actions enable once rows are picked.
    expect((screen.getByTestId('archive-batch') as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByTestId('archive-batch'))
    expect((await screen.findByTestId('archive-batch-restore') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('archive-select-all'))
    await waitFor(() => {
      expect((screen.getByTestId('archive-batch-restore') as HTMLButtonElement).disabled).toBe(false)
    })
    fireEvent.click(screen.getByTestId('archive-batch-restore'))
    await waitFor(() => {
      expect(requests.filter((r) => r.method === 'PATCH' && r.url.pathname.startsWith('/api/v1/sessions/'))).toHaveLength(2)
    })
    // 清空归档 is an enabled action that calls the purge route.
    fireEvent.pointerDown(screen.getByTestId('archive-more'), { button: 0, ctrlKey: false, pointerType: 'mouse', pointerId: 1 })
    const emptyTrash = await screen.findByRole('menuitem', { name: '清空归档' })
    expect(emptyTrash.getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(emptyTrash)
    // The confirm dialog carries the same label as the menu item.
    fireEvent.click((await screen.findAllByRole('button', { name: '清空归档' })).at(-1)!)
    await waitFor(() => {
      expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/data/archive/purge')).toBe(true)
    })
    // 自动清理周期 is a real select; choosing a period PATCHes ext.data.
    expect((screen.getByTestId('archive-retention-select') as HTMLButtonElement).disabled).toBe(false)
  })
})
