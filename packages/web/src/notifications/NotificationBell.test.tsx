/*
 * Notification bell acceptance (card F1.6): the badge shows the unread
 * count and hides at zero; a live `notification.created` event lands on
 * top of the list and raises the badge; 全部已读 calls
 * POST /notifications/read without ids (R26) and clears the badge; a
 * single row's 标为已读 posts just that id and marks only that row; the
 * empty and loading states render. Everything runs on the fake fetch Api
 * and the fake event pump — no network.
 */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { Api, Event } from '@infinia/v2-client'
import type { Notification } from '@infinia/v2-protocol'
import { ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../i18n/index.js'
import { ApiProvider } from '../chat/session/api.js'
import { installMenuDomStubs } from '../chat/header/harness.js'
import {
  createEventPump,
  createFakeApi,
  jsonResponse,
  noContentResponse,
  type FetchHandler,
  type RecordedRequest,
} from '../test/chatHarness.js'
import { NotificationBell } from './NotificationBell.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

const NOW = new Date()

function iso(minutesAgo: number): string {
  return new Date(NOW.getTime() - minutesAgo * 60_000).toISOString()
}

function makeNotification(overrides: Partial<Notification> & { id: string }): Notification {
  return {
    level: 'info',
    title: `通知 ${overrides.id}`,
    createdAt: iso(1),
    ...overrides,
  }
}

function notificationCreatedEvent(seq: number, id: string, title: string): Event {
  return {
    seq,
    ts: new Date().toISOString(),
    sessionId: '',
    turnId: null,
    type: 'notification.created',
    payload: { notificationId: id, level: 'info', title, body: '发布前检查 · 第 3 步' },
  }
}

interface NotificationWorld {
  handler: FetchHandler
  requests: RecordedRequest[]
  readPosts(): Array<string | null>
}

/** A stateful world: POST /notifications/read mutates the served list. */
function notificationWorld(initial: Notification[]): NotificationWorld {
  const items = initial.map((item) => ({ ...item }))
  const requests: RecordedRequest[] = []
  const bodies: Array<string | null> = []
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/notifications') {
      return jsonResponse(200, { items: [...items], nextCursor: null })
    }
    if (request.method === 'POST' && pathname === '/api/v1/notifications/read') {
      bodies.push(request.bodyText)
      const body = request.bodyText === null ? {} : (JSON.parse(request.bodyText) as { ids?: string[] })
      const ids = body.ids
      for (const item of items) {
        if (item.readAt !== undefined) continue
        if (ids === undefined || ids.includes(item.id)) item.readAt = '2026-12-02T00:00:00.000Z'
      }
      return noContentResponse()
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return {
    handler,
    requests,
    readPosts: () => bodies,
  }
}

interface RenderedBell {
  requests: RecordedRequest[]
  emit(event: Event): void
  unmount(): Promise<void>
}

function renderBell(handler: FetchHandler): RenderedBell {
  const fake = createFakeApi(handler)
  const pump = createEventPump()
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  // The bell's footer「查看全部」is a router link, so the bell mounts inside a
  // minimal router that registers exactly the two paths it touches — no app
  // shell, no duplicate bell; assertions are unchanged.
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const bellRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/bell',
    component: () => <NotificationBell connect={pump.connect} />,
  })
  const listRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/notifications',
    component: () => null,
  })
  rootRoute.addChildren([bellRoute, listRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/bell'] }),
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <RouterProvider router={router} />
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>,
  )
  return {
    requests: fake.requests,
    emit: (event) => pump.emit(event),
    unmount: async () => {
      view.unmount()
      await pump.done()
    },
  }
}

function badge(): HTMLElement | null {
  return document.querySelector('[data-part="notification-badge"]')
}

async function openPanel(): Promise<void> {
  // The bell mounts under a router, so the first commit can land a tick
  // after render — findBy waits for it before clicking.
  fireEvent.click(await screen.findByRole('button', { name: '通知中心' }))
  await screen.findByText('全部已读')
}

describe('NotificationBell', () => {
  it('shows the unread count as the badge and hides it at zero', async () => {
    const world = notificationWorld([
      makeNotification({ id: 'n_1' }),
      makeNotification({ id: 'n_2', readAt: '2026-12-01T00:00:00.000Z' }),
    ])
    const harness = renderBell(world.handler)
    await waitFor(() => {
      expect(badge()?.textContent).toBe('1')
    })
    expect(badge()?.getAttribute('aria-label')).toBe('1 条未读')
    await harness.unmount()

    const empty = notificationWorld([])
    const emptyHarness = renderBell(empty.handler)
    expect(await screen.findByRole('button', { name: '通知中心' })).toBeTruthy()
    expect(badge()).toBeNull()
    await emptyHarness.unmount()
  })

  it('pushes a live notification.created onto the top and raises the badge', async () => {
    const world = notificationWorld([makeNotification({ id: 'n_1' }), makeNotification({ id: 'n_2' })])
    const harness = renderBell(world.handler)
    await waitFor(() => {
      expect(badge()?.textContent).toBe('2')
    })

    act(() => {
      harness.emit(notificationCreatedEvent(1, 'n_3', '工作流运行失败'))
    })
    await waitFor(() => {
      expect(badge()?.textContent).toBe('3')
    })

    await openPanel()
    const firstTitle = document.querySelector('[data-part="notification-list"] [data-part="notification-item"] [data-part="notification-item-title"]')
    expect(firstTitle?.textContent).toBe('工作流运行失败')
    expect(firstTitle?.closest('[data-part="notification-item"]')?.getAttribute('data-unread')).toBe('true')
    await harness.unmount()
  })

  it('marks everything read through POST /notifications/read without ids', async () => {
    const world = notificationWorld([makeNotification({ id: 'n_1' }), makeNotification({ id: 'n_2' })])
    const harness = renderBell(world.handler)
    await waitFor(() => {
      expect(badge()?.textContent).toBe('2')
    })

    await openPanel()
    fireEvent.click(screen.getByRole('button', { name: '全部已读' }))

    await waitFor(() => {
      expect(world.readPosts()).toHaveLength(1)
    })
    expect(JSON.parse(world.readPosts()[0] ?? '{}')).toEqual({})

    // The settle invalidation refetches the (now read) server truth, so the
    // badge stays gone.
    await waitFor(() => {
      expect(badge()).toBeNull()
    })
    expect(document.querySelectorAll('[data-part="notification-item"][data-unread="true"]')).toHaveLength(0)
    await harness.unmount()
  })

  it('marks a single row read through POST with its id', async () => {
    const world = notificationWorld([makeNotification({ id: 'n_1' }), makeNotification({ id: 'n_2' })])
    const harness = renderBell(world.handler)
    await waitFor(() => {
      expect(badge()?.textContent).toBe('2')
    })

    await openPanel()
    const firstRow = document.querySelector('[data-part="notification-list"] [data-part="notification-item"]')
    if (firstRow === null) throw new Error('no notification row rendered')
    const markButton = firstRow.querySelector('[data-part="notification-mark-read"]')
    if (!(markButton instanceof HTMLElement)) throw new Error('unread row has no 标为已读 button')
    expect(markButton.textContent).toBe('标为已读')
    fireEvent.click(markButton)

    await waitFor(() => {
      expect(world.readPosts()).toHaveLength(1)
    })
    expect(JSON.parse(world.readPosts()[0] ?? '{}')).toEqual({ ids: ['n_1'] })

    await waitFor(() => {
      expect(badge()?.textContent).toBe('1')
    })
    expect(firstRow.getAttribute('data-unread')).toBe('false')
    await harness.unmount()
  })

  it('renders the empty state with the read-all action disabled', async () => {
    const world = notificationWorld([])
    const harness = renderBell(world.handler)
    await openPanel()
    expect(await screen.findByText('暂无通知')).toBeTruthy()
    const markAll = screen.getByRole('button', { name: '全部已读' })
    expect(markAll.hasAttribute('disabled')).toBe(true)
    expect(badge()).toBeNull()
    await harness.unmount()
  })

  it('renders the loading state while the list request is in flight', async () => {
    // The response body only arrives once the test releases it.
    let release!: (payload: unknown) => void
    const handler: FetchHandler = (request) => {
      if (request.method === 'GET' && request.url.pathname === '/api/v1/notifications') {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              release = (payload: unknown) => {
                controller.enqueue(new TextEncoder().encode(JSON.stringify(payload)))
                controller.close()
              }
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    const harness = renderBell(handler)
    await openPanel()
    expect(screen.getByRole('status').textContent).toBe('正在加载…')
    release({ items: [], nextCursor: null })
    await waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull()
    })
    await harness.unmount()
  })
})
