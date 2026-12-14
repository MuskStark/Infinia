// §9.4 新增待办「通知查看全部」: the /notifications route renders the full
// list page — filter by producer kind (全部 / 审批等待 / 运行失败), 全部已读
// posts the bulk read, and the bell panel's footer link lands on the page.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Notification } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../chat/session/api.js'
import { initI18n } from '../i18n/index.js'
import {
  createFakeApi,
  jsonResponse,
  noContentResponse,
  renderChatRoute,
  type FetchHandler,
  type RecordedRequest,
} from '../test/chatHarness.js'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { NotificationBell } from './NotificationBell.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

let seq = 0
function notification(title: string, overrides: Partial<Notification> = {}): Notification {
  seq += 1
  return {
    id: `n_${seq}`,
    level: title === 'Run failed' ? 'error' : title === 'Approval required' ? 'warning' : 'info',
    title,
    createdAt: '2026-12-01T08:00:00Z',
    ...overrides,
  }
}

function listWorld(initial: Notification[]): {
  handler: FetchHandler
  requests: RecordedRequest[]
  readBodies: Array<string | null>
} {
  const items = initial.map((item) => ({ ...item }))
  const requests: RecordedRequest[] = []
  const readBodies: Array<string | null> = []
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/notifications') {
      return jsonResponse(200, { items: [...items], nextCursor: null })
    }
    if (request.method === 'POST' && pathname === '/api/v1/notifications/read') {
      readBodies.push(request.bodyText)
      for (const item of items) item.readAt = '2026-12-02T00:00:00.000Z'
      return noContentResponse()
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return { handler, requests, readBodies }
}

describe('NotificationsListPage (/notifications)', () => {
  it('renders every notification with title and time', async () => {
    const world = listWorld([
      notification('Approval required'),
      notification('Run failed'),
      notification('随手记'),
    ])
    renderChatRoute('/notifications', { handler: world.handler })
    expect(await screen.findByRole('heading', { name: '全部通知' })).toBeTruthy()
    // The rows ride the list fetch — await the first, then the rest are there.
    expect(await screen.findByText('Approval required')).toBeTruthy()
    expect(screen.getByText('Run failed')).toBeTruthy()
    expect(screen.getByText('随手记')).toBeTruthy()
  })

  it('filters by producer kind', async () => {
    const world = listWorld([
      notification('Approval required'),
      notification('Run failed'),
      notification('随手记'),
    ])
    renderChatRoute('/notifications', { handler: world.handler })
    await screen.findByText('Approval required')

    fireEvent.click(screen.getByRole('button', { name: '审批等待' }))
    expect(screen.getByText('Approval required')).toBeTruthy()
    expect(screen.queryByText('Run failed')).toBeNull()
    expect(screen.queryByText('随手记')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '运行失败' }))
    expect(screen.getByText('Run failed')).toBeTruthy()
    expect(screen.queryByText('Approval required')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '全部' }))
    expect(screen.getByText('随手记')).toBeTruthy()
  })

  it('全部已读 POSTs the bulk read without ids', async () => {
    const world = listWorld([notification('Approval required'), notification('Run failed')])
    renderChatRoute('/notifications', { handler: world.handler })
    await screen.findByText('Approval required')
    fireEvent.click(screen.getByRole('button', { name: '全部已读' }))
    await waitFor(() => {
      expect(world.readBodies).toEqual(['{}'])
    })
  })

  it('shows the empty state without notifications', async () => {
    const world = listWorld([])
    renderChatRoute('/notifications', { handler: world.handler })
    expect(await screen.findByText('暂无通知')).toBeTruthy()
  })
})

describe('bell「查看全部」link', () => {
  it('navigates to /notifications from the bell panel footer', async () => {
    const world = listWorld([notification('Approval required')])
    const fake = createFakeApi(world.handler)
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    // The bell under the real route tree: the footer link rides the router.
    const { createMemoryHistory, RouterProvider } = await import('@tanstack/react-router')
    const { createAppRouter } = await import('../app/router.js')
    const history = createMemoryHistory({ initialEntries: ['/'] })
    render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={fake.api}>
          <ToastHost labels={{ close: '关闭' }}>
            <DialogHost>
              <RouterProvider router={createAppRouter(history)} />
            </DialogHost>
          </ToastHost>
        </ApiProvider>
      </QueryClientProvider>,
    )
    const bell = await screen.findByRole('button', { name: '通知中心' })
    fireEvent.click(bell)
    const viewAll = await screen.findByRole('link', { name: '查看全部' })
    expect(viewAll.getAttribute('href')).toBe('/notifications')
    fireEvent.click(viewAll)
    expect(await screen.findByRole('heading', { name: '全部通知' })).toBeTruthy()
  })
})
