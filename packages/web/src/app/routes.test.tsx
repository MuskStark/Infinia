// F0.7 acceptance, updated by F2.1 and §9.4: the chat routes now render the
// real chat page through the provider harness (no network), settings renders
// the F4.1 skeleton (grouped nav + localized section), and every other route
// still renders its placeholder title (zh). Unknown paths fall through to
// the 404 page. Routers are memory-history, so no browser URL and no network
// are involved.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { installMenuDomStubs } from '../chat/header/harness.js'
import {
  jsonResponse,
  renderChatRoute,
  type FetchHandler,
} from '../test/chatHarness.js'
import { chatWorld, makeSession } from '../test/chatWorld.js'
import { createTestRouter } from './router.js'

beforeAll(async () => {
  // jsdom lacks the pointer-capture DOM bits the Radix menu layer touches
  // (the run-form sandbox picker in the wiring test below).
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

/** The shell's chrome (title band, palette) reads react-query caches: a bare
 *  client keeps those queries disabled in these route-level checks. The
 *  platform seam rides along (F4.8's settings pages read capabilities) and
 *  the toast/dialog hosts sit above the router exactly as App composes them. */
function renderAt(path: string): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={undefined}>
            <RouterProvider router={createTestRouter([path])} />
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
}

/** The empty store world the two /store route tests read (card R10.22). */
function storeWorldHandler(request: Parameters<FetchHandler>[0]): Response {
  const { method } = request
  const { pathname } = request.url
  if (method === 'GET' && pathname === '/api/v1/store/catalog') {
    return jsonResponse(200, { items: [], nextCursor: null, fetchedAt: '2026-12-01T08:00:00.000Z', stale: false })
  }
  if (method === 'GET' && pathname === '/api/v1/store/installed') {
    return jsonResponse(200, { items: [], nextCursor: null })
  }
  if (method === 'POST' && pathname === '/api/v1/store/check') {
    return jsonResponse(200, { items: [] })
  }
  return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
}

describe('route table', () => {
  it.each([
    ['/workflows', '工作流'],
    ['/workflows/wf-42', '工作流 wf-42'],
    ['/schedules', '定时任务'],
    ['/extensions', '扩展'],
    // /store left this table (card R10.22): it is no longer a placeholder —
    // its page needs an Api, and the real-page test below covers it. /about
    // also left: R87 (card U5) removed the about page's in-page heading.
  ] as const)('renders the placeholder for %s', async (path, title) => {
    renderAt(path)
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy()
  })

  it('renders the F4.1 settings skeleton for /settings/general', async () => {
    renderAt('/settings/general')
    expect(await screen.findByRole('navigation', { name: '设置' })).toBeTruthy()
    expect(screen.getByRole('link', { name: '外观' })).toBeTruthy()
  })

  it('renders settings as its own window without the main title band or rail (R100, card U5)', async () => {
    renderAt('/settings/general')
    expect(await screen.findByRole('navigation', { name: '设置' })).toBeTruthy()
    // R100: the settings title bar tops the window; the main shell's title
    // band and icon rail are NOT rendered next to it.
    expect(document.querySelector('[data-part="settings-titlebar"]')).not.toBeNull()
    expect(document.querySelector('[data-part="settings-nav"]')).not.toBeNull()
    expect(document.querySelector('[data-part="title-band"]')).toBeNull()
    expect(screen.queryByRole('navigation', { name: '主导航' })).toBeNull()
  })

  it('labels the settings content region instead of a visible heading (R87, card U5)', async () => {
    renderAt('/settings/general')
    await screen.findByRole('navigation', { name: '设置' })
    // R87: no in-page section heading — the content region carries the
    // accessible label (the section's nav copy) instead.
    expect(document.querySelector('[data-part="settings-section-title"]')).toBeNull()
    const detail = document.querySelector('[data-part="settings-detail"]')
    expect(detail?.getAttribute('aria-label')).toBe('通用')
    // R128 ② (E227 修订, card R9.4): the detail area is a plain layout box —
    // no padding, no own scrolling; the section's settings-column owns both
    // (supersedes R121's p-6).
    expect(detail?.className).not.toContain('p-6')
    expect(detail?.className).not.toContain('overflow-auto')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: '通用' })).toBeNull()
  })

  it('renders the 404 page for an unknown path', async () => {
    renderAt('/definitely/not/a/route')
    expect(await screen.findByRole('heading', { name: '页面不存在' })).toBeTruthy()
    expect(screen.getByText('没有匹配这个地址的路由。')).toBeTruthy()
  })

  // Card U19 (specs/web R118): every route renders its content inside the
  // shared PageScroll container — the page's own scroll container — so no
  // route ever makes the DOCUMENT scroll. On the pre-U19 code every
  // assertion below fails: the pages grew past the shell (min-h-screen
  // roots, an unconstrained min-h-screen shell) and the document scrolled.
  // The harness is renderChatRoute (Api provided) rather than renderAt:
  // the in-flight parallel card's TitleBand currently requires an Api
  // (useNewSessionAction) and crashes the renderAt tree before any page
  // renders — A/B-verified against HEAD and reported, not fixed here.
  describe('per-page scrolling contract (card U19, R118)', () => {
    const routesWithPageScroll = [
      '/workflows',
      '/workflows/wf-42',
      '/schedules',
      '/extensions',
      '/store',
      '/notifications',
      '/about',
    ] as const
    // /settings/* is not in this table: the settings window keeps its own
    // R110 contract (settings-detail is the only scroller there — verified,
    // not redesigned; its zoom-safe shell class is asserted in
    // settingsWindow.test.tsx). The chat routes are covered above.

    it.each(routesWithPageScroll)('wraps %s in the page scroll container', async (path) => {
      renderChatRoute(path)
      await waitFor(() => {
        expect(document.querySelector('[data-part="page-scroll"]')).not.toBeNull()
      })
      const scroller = document.querySelector('[data-part="page-scroll"]')
      expect(scroller?.className).toContain('min-h-0')
      expect(scroller?.className).toContain('flex-1')
    })

    it('pins the main shell to the viewport and clips it — the document never scrolls', async () => {
      renderChatRoute('/store', { handler: storeWorldHandler })
      await screen.findByRole('heading', { name: '插件' })
      const shell = document.querySelector('.app-shell')
      expect(shell).not.toBeNull()
      // Cherry's structure: one viewport-high overflow-hidden shell; the
      // app-vh class derives the height from the zoom-compensated viewport.
      expect(shell?.className).toContain('app-vh')
      expect(shell?.className).toContain('overflow-hidden')
      expect(shell?.className).not.toContain('min-h-screen')
    })
  })

  it('renders the real about page with the health version for /about (specs/web R30, E49)', async () => {
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/health') {
        return jsonResponse(200, { status: 'ok', version: '9.9.9-test' })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
    }
    renderChatRoute('/about', { handler })
    // R87 (card U5): the about page carries no in-page section heading
    // anymore — the version line proves the real page rendered.
    expect(await screen.findByText('版本 9.9.9-test')).toBeTruthy()
    // The real page component (data-page="settings-about"), not the placeholder.
    expect(document.querySelector('[data-page="settings-about"]')).not.toBeNull()
    expect(screen.getAllByText(/AGPL-3\.0/).length).toBeGreaterThan(0)
  })

  it('renders the real store page for /store (specs/web R130, card R10.22)', async () => {
    // The R31 coming-soon empty state is gone: the page is the R130
    // master-page and needs an Api, so this rides renderChatRoute.
    renderChatRoute('/store', { handler: storeWorldHandler })
    expect(await screen.findByRole('heading', { name: '插件' })).toBeTruthy()
    expect(document.querySelector('[data-part="store-layout"]')).not.toBeNull()
    expect(document.querySelector('[data-part="store-aside"]')).not.toBeNull()
  })

  it('keeps the extensions overview reachable from the store page (specs/web R105 / R130 修订, card R10.22)', async () => {
    renderChatRoute('/store', { handler: storeWorldHandler })
    // The 插件 rail entry lands here, so the 扩展 link is what keeps
    // /extensions on the graph after it left the rail (R130's revision of
    // the R105 entry — same affordance, moved below the four type buttons).
    const extensions = await screen.findByRole('link', { name: '扩展' })
    expect(extensions.getAttribute('href')).toBe('/extensions')
  })

  // R124 (card U21, E239): the tools page route — the「工具」rail entry
  // lands here and the page renders under the real provider stack, so this
  // uses renderChatRoute (renderAt carries no Api, which ToolsPage needs).
  it('renders the tools page and marks the 工具 rail entry current for /tools (specs/web R124)', async () => {
    const handler: FetchHandler = (request) => {
      if (request.method === 'GET' && request.url.pathname === '/api/v1/mcp/servers') {
        return jsonResponse(200, { items: [], nextCursor: null })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
    }
    renderChatRoute('/tools', { handler })
    expect(await screen.findByRole('heading', { name: '工具' })).toBeTruthy()
    expect(await screen.findByText('暂无可用的工具')).toBeTruthy()
    expect(screen.getByRole('link', { name: '工具' }).getAttribute('aria-current')).toBe('page')
  })

  it('renders the chat page for /, booted into the empty session (R109)', async () => {
    // Card U17: `/` runs the R27 reuse-or-create boot, so the route lands in
    // a real session — here the empty one the list already holds.
    const empty = makeSession({ id: 's_empty', title: '' })
    const world = chatWorld({ sessions: [empty], detail: empty })
    renderChatRoute('/', { handler: world.handler })
    expect(await screen.findByRole('heading', { name: '新会话' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: '选择模型' })).toBeTruthy()
    // Card U19 (R118): the chat route is bounded by the shell and clips —
    // its own layout owns the internal scrolling.
    const scroller = document.querySelector('[data-part="page-scroll"]')
    expect(scroller).not.toBeNull()
    expect(scroller?.className).toContain('overflow-hidden')
  })

  it('renders the chat page with the session title for /sessions/:id', async () => {
    const session = makeSession({ id: 's_abc123', title: '整理周报要点' })
    const world = chatWorld({ sessions: [session] })
    renderChatRoute('/sessions/s_abc123', { handler: world.handler })
    expect(await screen.findByRole('heading', { name: '整理周报要点' })).toBeTruthy()
  })

  it('mounts the F3.3 run form on /workflows/:id: 运行 opens it, submit POSTs the run and opens the run stream', async () => {
    // The run panel's SSE transport rides window.fetch (host bootstrap seam);
    // the stub records the subscription and holds the stream open.
    const sseCalls: URL[] = []
    const originalFetch = window.fetch
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      void init
      sseCalls.push(new URL(String(input)))
      return new Response(new ReadableStream<Uint8Array>({ start() {} }), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    }
    const workflow = {
      id: 'w_form',
      name: '发布前检查',
      createdAt: '2026-12-01T08:00:00Z',
      updatedAt: '2026-12-01T08:00:00Z',
      graph: {
        nodes: [
          {
            id: 'start',
            type: 'start',
            inputs: [{ id: 'path', type: 'string', label: '文件路径', required: true }],
          },
          { id: 'read', type: 'tool', tool: 'read-file', params: {}, label: '读文件' },
        ],
        edges: [],
      },
    }
    const runs: unknown[] = []
    const handler: FetchHandler = (request) => {
      const { pathname } = request.url
      if (request.method === 'GET' && pathname === '/api/v1/workflows') {
        return jsonResponse(200, { items: [workflow], nextCursor: null })
      }
      if (request.method === 'GET' && pathname === '/api/v1/workflows/w_form') {
        return jsonResponse(200, workflow)
      }
      if (request.method === 'GET' && pathname === '/api/v1/workflows/w_form/runs') {
        return jsonResponse(200, { items: runs, nextCursor: null })
      }
      if (request.method === 'POST' && pathname === '/api/v1/workflows/w_form/runs') {
        const run = {
          id: 'r_new',
          workflowId: 'w_form',
          status: 'running',
          steps: [],
          startedAt: new Date().toISOString(),
        }
        runs.unshift(run)
        return jsonResponse(202, run)
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    try {
      const harness = renderChatRoute('/workflows/w_form', { handler })
      expect(await screen.findByRole('heading', { name: '发布前检查' })).toBeTruthy()

      // 运行 mounts the form card — never a direct empty-input start.
      fireEvent.click(screen.getByRole('button', { name: '运行' }))
      expect(await screen.findByText('运行：发布前检查')).toBeTruthy()
      expect(document.querySelector('[data-part="run-form"]')).not.toBeNull()

      // Fill the required field, pick 工作区可写, submit.
      fireEvent.change(screen.getByLabelText('文件路径'), { target: { value: 'a.md' } })
      fireEvent.keyDown(screen.getByRole('button', { name: '沙箱级别' }), { key: 'Enter' })
      fireEvent.click(await screen.findByRole('menuitemradio', { name: '工作区可写' }))
      fireEvent.click(screen.getByRole('button', { name: '开始运行' }))

      await waitFor(() => {
        const post = harness.requests.find(
          (entry) => entry.method === 'POST' && entry.url.pathname === '/api/v1/workflows/w_form/runs',
        )
        expect(post !== undefined).toBe(true)
        expect(JSON.parse(post?.bodyText ?? '{}')).toEqual({ input: { path: 'a.md' }, sandbox: 'workspace-write' })
      })
      // The panel closed the form and subscribed to the accepted run's log.
      await waitFor(() => {
        expect(
          sseCalls.some((url) => url.pathname === '/api/v1/events' && url.searchParams.get('sessionId') === 'r_new'),
        ).toBe(true)
      })
      await waitFor(() => {
        expect(screen.queryByText('运行：发布前检查')).toBeNull()
      })
    } finally {
      window.fetch = originalFetch
    }
  })
})
