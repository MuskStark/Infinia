/*
 * Card F2.15 变更 tab: rows carry the accumulated +added / -removed line
 * counts; single-file revert and revert-all each confirm (danger) first,
 * call POST /workspace/revert with the right body, and re-request the
 * change list through the invalidation; a failing revert surfaces a toast;
 * empty and truncated lists render their states.
 */
import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createApi } from '@infinia/v2-client'
import type { FileChange } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { useTranslation } from 'react-i18next'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../session/api.js'
import {
  createFakeApi,
  jsonResponse,
  noContentResponse,
  TEST_BASE_URL,
  type RecordedRequest,
} from '../../test/chatHarness.js'
import { ChangesList } from './ChangesList.js'
import { diffQueryKey } from './queries.js'
import { workspaceHandler, type WorkspaceWorld } from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  cleanup()
})

const CHANGES: FileChange[] = [
  { path: 'src/a.ts', status: 'modified', additions: 12, deletions: 3 },
  { path: 'docs/g.md', status: 'added', additions: 4, deletions: 0 },
]

const OK_WORLD: WorkspaceWorld = {
  tree: () => ({ items: [], nextCursor: null }),
  changes: { items: CHANGES, nextCursor: null },
  file: () => null,
}

interface ChangesHarness {
  view: ReturnType<typeof rtlRender>
  requests: RecordedRequest[]
  unmount(): void
}

function ChangesProviders({
  api,
  queryClient,
  sessionId,
}: {
  api: ReturnType<typeof createFakeApi>['api']
  queryClient: QueryClient
  sessionId?: string | undefined
}): ReactNode {
  const { t } = useTranslation()
  return (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={api}>
        <ToastHost labels={{ close: t('app.common.close') }}>
          <DialogHost>
            <ChangesList sessionId={sessionId} />
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>
  )
}

function renderChanges(world: WorkspaceWorld, sessionId?: string): ChangesHarness {
  const fake = createFakeApi(workspaceHandler(world))
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = rtlRender(<ChangesProviders api={fake.api} queryClient={queryClient} sessionId={sessionId} />)
  return { view, requests: fake.requests, unmount: () => view.unmount() }
}

function changesGets(requests: readonly RecordedRequest[]): RecordedRequest[] {
  return requests.filter((request) => request.method === 'GET' && request.url.pathname === '/api/v1/workspace/changes')
}

function revertPosts(requests: readonly RecordedRequest[]): RecordedRequest[] {
  return requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/workspace/revert')
}

async function confirmDialog(messagePart: string): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(new RegExp(messagePart))).toBeTruthy()
  const confirm = within(dialog).getByRole('button', { name: '回滚' })
  fireEvent.click(confirm)
  return dialog
}

beforeEach(() => {
  localStorage.clear()
})

describe('ChangesList', () => {
  it('renders one card per change with status and accumulated +added/-removed lines', async () => {
    const harness = renderChanges(OK_WORLD)

    const card = (await screen.findByText('src/a.ts')).closest('[data-part="change-card"]')
    if (card === null) throw new Error('change card missing')
    expect(within(card as HTMLElement).getByText('修改')).toBeTruthy()
    expect(within(card as HTMLElement).getByText('+12')).toBeTruthy()
    expect(within(card as HTMLElement).getByText('-3')).toBeTruthy()
    expect(screen.getByText('+4')).toBeTruthy()
    expect(changesGets(harness.requests)).toHaveLength(1)
    harness.unmount()
  })

  it('shows the empty state when there are no changes', async () => {
    const harness = renderChanges({ ...OK_WORLD, changes: { items: [], nextCursor: null } })

    await screen.findByText('暂无变更')
    expect(harness.view.container.querySelector('[data-part="changes-empty"]')).not.toBeNull()
    expect(screen.queryByText('全部回滚')).not.toBeNull() // header actions still reachable
    harness.unmount()
  })

  it('shows the truncated hint when the change page is paged off', async () => {
    const harness = renderChanges({ ...OK_WORLD, changes: { items: CHANGES, nextCursor: 'c1' } })

    await screen.findByText('变更过多，只显示前面一部分')
    expect(harness.view.container.querySelector('[data-part="changes-truncated"]')).not.toBeNull()
    harness.unmount()
  })

  it('shows an error state when the change list fails to load', async () => {
    const harness = renderChanges({ ...OK_WORLD, changesFail: true })

    await screen.findByText('变更加载失败')
    expect(harness.view.container.querySelector('[data-part="changes-error"]')).not.toBeNull()
    harness.unmount()
  })

  it('reverts one file only after a danger confirm, then re-requests the change list', async () => {
    const harness = renderChanges(OK_WORLD)
    await screen.findByText('src/a.ts')
    expect(changesGets(harness.requests)).toHaveLength(1)

    // 取消:不产生任何请求。
    fireEvent.click(screen.getByRole('button', { name: '回滚 src/a.ts' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/会把「src\/a.ts」恢复到变更前的状态/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(revertPosts(harness.requests)).toHaveLength(0)

    // 确认:POST 带 path,变更列表重新请求。
    fireEvent.click(screen.getByRole('button', { name: '回滚 src/a.ts' }))
    await confirmDialog('回滚这个文件')
    await waitFor(() => expect(revertPosts(harness.requests)).toHaveLength(1))
    expect(revertPosts(harness.requests).map((request) => request.bodyText)).toEqual(['{"path":"src/a.ts"}'])
    await waitFor(() => expect(changesGets(harness.requests)).toHaveLength(2))
    harness.unmount()
  })

  it('reverts everything after a danger confirm, posting a body without path', async () => {
    const harness = renderChanges(OK_WORLD)
    await screen.findByText('src/a.ts')

    fireEvent.click(screen.getByRole('button', { name: '全部回滚' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/2 个文件/)).toBeTruthy()

    await confirmDialog('全部回滚')
    await waitFor(() => expect(revertPosts(harness.requests)).toHaveLength(1))
    expect(revertPosts(harness.requests).map((request) => request.bodyText)).toEqual(['{}'])
    await waitFor(() => expect(changesGets(harness.requests)).toHaveLength(2))
    harness.unmount()
  })

  it('shows an error toast when the revert request fails', async () => {
    const harness = renderChanges({ ...OK_WORLD, revertFails: true })
    await screen.findByText('src/a.ts')

    fireEvent.click(screen.getByRole('button', { name: '回滚 docs/g.md' }))
    await confirmDialog('回滚这个文件')

    const viewport = await screen.findByText('回滚失败，请重试。')
    const toastViewport = viewport.closest('[data-toast-viewport]')
    expect(toastViewport).not.toBeNull()
    expect(toastViewport?.querySelector('[data-kind="error"]')).not.toBeNull()
    // 失败同样触发刷新(settled 后失效),变更列表重新请求。
    await waitFor(() => expect(changesGets(harness.requests)).toHaveLength(2))
    harness.unmount()
  })

  it('re-requests the change list when the refresh button is clicked', async () => {
    const harness = renderChanges(OK_WORLD)
    await screen.findByText('src/a.ts')
    expect(changesGets(harness.requests)).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    await waitFor(() => expect(changesGets(harness.requests)).toHaveLength(2))
    expect(revertPosts(harness.requests)).toHaveLength(0)
    harness.unmount()
  })

  it('disables revert-all while a revert request is pending', async () => {
    const releaseRef: { current: (() => void) | null } = { current: null }
    const requests: RecordedRequest[] = []
    // createFakeApi's FetchHandler is sync; this case needs a hanging
    // response, so it builds the same fake fetch inline (async).
    const fakeFetch: typeof fetch = async (input, init) => {
      const recorded: RecordedRequest = {
        url: new URL(String(input)),
        method: init?.method ?? 'GET',
        bodyText: typeof init?.body === 'string' ? init.body : null,
      }
      requests.push(recorded)
      const { pathname } = recorded.url
      if (pathname === '/api/v1/workspace/changes') return jsonResponse(200, OK_WORLD.changes)
      if (pathname === '/api/v1/workspace/revert' && recorded.method === 'POST') {
        return new Promise<Response>((resolve) => {
          releaseRef.current = () => resolve(noContentResponse())
        })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'unexpected', details: {} } })
    }
    const api = createApi({ fetch: fakeFetch, baseUrl: TEST_BASE_URL, token: 'test-token' })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const harness: ChangesHarness = {
      view: rtlRender(<ChangesProviders api={api} queryClient={queryClient} />),
      requests,
      unmount: () => {},
    }

    await screen.findByText('src/a.ts')
    fireEvent.click(screen.getByRole('button', { name: '全部回滚' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '回滚' }))

    await waitFor(() => expect(screen.getByRole('button', { name: '全部回滚' })).toHaveProperty('disabled', true))
    releaseRef.current?.()
    await waitFor(() => expect(screen.getByRole('button', { name: '全部回滚' })).toHaveProperty('disabled', false))

    harness.view.unmount()
  })
})

describe('ChangesList diff preview (third walkthrough item 1)', () => {
  const DIFF_PAGE = {
    path: 'src/a.ts',
    diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n context stays',
    truncated: false,
  }
  const DIFF_WORLD: WorkspaceWorld = {
    ...OK_WORLD,
    diff: (path) => (path === 'src/a.ts' ? DIFF_PAGE : null),
  }

  function diffGets(requests: readonly RecordedRequest[]): RecordedRequest[] {
    return requests.filter((request) => request.method === 'GET' && request.url.pathname === '/api/v1/workspace/diff')
  }

  it('opens the diff from a keyboard-reachable row button, calling GET /workspace/diff?path=…', async () => {
    // The query key separates sessions and paths, per the card contract.
    expect(diffQueryKey('s_01', 'src/a.ts')).toEqual(['workspace', 'diff', 's_01', 'src/a.ts'])

    const harness = renderChanges(DIFF_WORLD, 's_01')
    await screen.findByText('src/a.ts')

    // A real button with an accessible name — keyboard operable by contract.
    const open = screen.getByRole('button', { name: '查看 src/a.ts 的差异' })
    expect(open.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(open)

    await waitFor(() => expect(diffGets(harness.requests)).toHaveLength(1))
    expect(diffGets(harness.requests)[0]?.url.searchParams.get('path')).toBe('src/a.ts')

    // The preview replaces the list; add/remove rows are highlighted.
    expect(document.querySelector('[data-part="diff-preview"]')).not.toBeNull()
    expect(document.querySelector('[data-part="diff-preview-path"]')?.textContent).toBe('src/a.ts')
    const added = await screen.findByText(/const a = 2;/)
    expect(added.closest('[data-part="diff-body"]')).not.toBeNull()
    expect(added.closest('[data-kind]')?.getAttribute('data-kind')).toBe('add')
    const removed = screen.getByText(/const a = 1;/)
    expect(removed.closest('[data-kind]')?.getAttribute('data-kind')).toBe('remove')
    expect(screen.getByText(/context stays/).closest('[data-kind]')?.getAttribute('data-kind')).toBe('context')

    // The back button returns to the list.
    fireEvent.click(screen.getByRole('button', { name: '返回变更列表' }))
    expect(await screen.findByText('src/a.ts')).toBeTruthy()
    expect(document.querySelector('[data-part="diff-preview"]')).toBeNull()
    harness.unmount()
  })

  it('keeps the list and shows the loading state while the diff is in flight', async () => {
    const requests: RecordedRequest[] = []
    const releaseRef: { current: (() => void) | null } = { current: null }
    const fakeFetch: typeof fetch = async (input, init) => {
      const recorded: RecordedRequest = {
        url: new URL(String(input)),
        method: init?.method ?? 'GET',
        bodyText: typeof init?.body === 'string' ? init.body : null,
      }
      requests.push(recorded)
      const { pathname } = recorded.url
      if (pathname === '/api/v1/workspace/changes') return jsonResponse(200, OK_WORLD.changes)
      if (pathname === '/api/v1/workspace/diff') {
        return new Promise<Response>((resolve) => {
          releaseRef.current = () => resolve(jsonResponse(200, DIFF_PAGE))
        })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'unexpected', details: {} } })
    }
    const api = createApi({ fetch: fakeFetch, baseUrl: TEST_BASE_URL, token: 'test-token' })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const harness: ChangesHarness = {
      view: rtlRender(<ChangesProviders api={api} queryClient={queryClient} />),
      requests,
      unmount: () => {},
    }

    await screen.findByText('src/a.ts')
    fireEvent.click(screen.getByRole('button', { name: '查看 src/a.ts 的差异' }))
    expect(await screen.findByText('正在加载差异…')).toBeTruthy()

    releaseRef.current?.()
    await screen.findByText(/const a = 2;/)
    harness.view.unmount()
  })

  it('shows an error toast when the diff request fails', async () => {
    const harness = renderChanges({ ...DIFF_WORLD, diffFails: true }, 's_01')
    await screen.findByText('src/a.ts')

    fireEvent.click(screen.getByRole('button', { name: '查看 src/a.ts 的差异' }))

    // The failure text exists twice — the inline alert and the toast; the
    // toast copy must sit in the toast viewport as an error toast.
    await waitFor(() => {
      const copies = screen.getAllByText('差异加载失败，请重试。')
      expect(
        copies.some((node) => node.closest('[data-toast-viewport]') !== null),
        'no copy of the failure text inside the toast viewport',
      ).toBe(true)
    })
    const toastCopy = screen
      .getAllByText('差异加载失败，请重试。')
      .find((node) => node.closest('[data-toast-viewport]') !== null)
    expect(toastCopy?.closest('[data-toast-viewport]')?.querySelector('[data-kind="error"]')).not.toBeNull()
    expect(document.querySelector('[data-part="diff-error"]')).not.toBeNull()
    harness.unmount()
  })

  it('marks the preview truncated when the server paged the diff', async () => {
    const harness = renderChanges(
      { ...DIFF_WORLD, diff: (path) => (path === 'src/a.ts' ? { ...DIFF_PAGE, truncated: true } : null) },
      's_01',
    )
    await screen.findByText('src/a.ts')
    fireEvent.click(screen.getByRole('button', { name: '查看 src/a.ts 的差异' }))

    await screen.findByText(/const a = 2;/)
    expect(document.querySelector('[data-part="truncated"]')?.textContent).toBe('已截断')
    harness.unmount()
  })

  it('clears the preview once a revert removes the selected file from the list', async () => {
    let reverted = false
    const requests: RecordedRequest[] = []
    const fakeFetch: typeof fetch = async (input, init) => {
      const recorded: RecordedRequest = {
        url: new URL(String(input)),
        method: init?.method ?? 'GET',
        bodyText: typeof init?.body === 'string' ? init.body : null,
      }
      requests.push(recorded)
      const { pathname } = recorded.url
      if (pathname === '/api/v1/workspace/changes') {
        return jsonResponse(200, reverted ? { items: [], nextCursor: null } : OK_WORLD.changes)
      }
      if (pathname === '/api/v1/workspace/diff') {
        return jsonResponse(200, DIFF_PAGE)
      }
      if (pathname === '/api/v1/workspace/revert' && recorded.method === 'POST') {
        reverted = true
        return noContentResponse()
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'unexpected', details: {} } })
    }
    const api = createApi({ fetch: fakeFetch, baseUrl: TEST_BASE_URL, token: 'test-token' })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const harness: ChangesHarness = {
      view: rtlRender(<ChangesProviders api={api} queryClient={queryClient} sessionId="s_01" />),
      requests,
      unmount: () => {},
    }

    await screen.findByText('src/a.ts')
    fireEvent.click(screen.getByRole('button', { name: '查看 src/a.ts 的差异' }))
    await screen.findByText(/const a = 2;/)

    // While the preview is open the header (and revert-all) stays reachable;
    // reverting drops the file from the list, and the open preview clears.
    fireEvent.click(screen.getByRole('button', { name: '全部回滚' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '回滚' }))
    await waitFor(() => expect(revertPosts(requests)).toHaveLength(1))

    // The invalidated change list comes back empty — the row is gone and the
    // diff preview clears with it, leaving the empty state.
    await waitFor(() => expect(document.querySelector('[data-part="diff-preview"]')).toBeNull())
    expect(document.querySelector('[data-part="changes-empty"]')).not.toBeNull()
    harness.view.unmount()
  })
})
