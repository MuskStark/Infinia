/*
 * The 「工作流」 entry route (ui-workflow R40, written first): `/flow` opens
 * the canvas directly — the remembered workflow while it exists, else the
 * newest one — and falls back to the list page when there is nothing to
 * open or the list cannot be read. The jump replaces the entry, and nothing
 * renders while the list loads.
 */
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../test/chatHarness.js'
import { FlowEntry } from './FlowEntry.js'
import { LAST_OPENED_KEY } from './lastOpened.js'

const WORKFLOWS = [
  { id: 'w_new', name: '最新', createdAt: '2026-12-21T10:00:00Z', updatedAt: '2026-12-21T10:00:00Z', graph: { nodes: [], edges: [] } },
  { id: 'w_old', name: '较早', createdAt: '2026-12-20T10:00:00Z', updatedAt: '2026-12-20T10:00:00Z', graph: { nodes: [], edges: [] } },
]

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(cleanup)

function world(answer: 'list' | 'empty' | 'error'): { handler: FetchHandler } {
  const handler: FetchHandler = (request) => {
    if (request.url.pathname === '/api/v1/workflows') {
      if (answer === 'error') return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
      return jsonResponse(200, { items: answer === 'empty' ? [] : WORKFLOWS, nextCursor: null })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
  return { handler }
}

async function mount(answer: 'list' | 'empty' | 'error' = 'list'): Promise<{
  container: HTMLElement
  history: ReturnType<typeof createMemoryHistory>
}> {
  const { handler } = world(answer)
  const fake = createFakeApi(handler)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // Only the entry is registered: the landing routes belong to other tests,
  // so the landing is read from the history, not from a rendered page.
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const entryRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/flow',
    component: () => <FlowEntry api={fake.api} />,
  })
  rootRoute.addChildren([entryRoute])
  const history = createMemoryHistory({ initialEntries: ['/flow'] })
  const router = createRouter({ routeTree: rootRoute, history })
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <RouterProvider router={router} />
      </ApiProvider>
    </QueryClientProvider>,
  )
  return { container, history }
}

async function lands(history: ReturnType<typeof createMemoryHistory>, expected: string): Promise<void> {
  await waitFor(() => {
    expect(history.location.pathname).toBe(expected)
  })
}

describe('FlowEntry (R40)', () => {
  it('opens the canvas of the workflow the builder last showed', async () => {
    window.localStorage.setItem(LAST_OPENED_KEY, 'w_old')
    const { history } = await mount()
    await lands(history, '/workflows/w_old/builder')
  })

  it('falls back to the newest workflow when the remembered one is gone', async () => {
    window.localStorage.setItem(LAST_OPENED_KEY, 'w_deleted')
    const { history } = await mount()
    await lands(history, '/workflows/w_new/builder')
  })

  it('opens the newest workflow when nothing was ever opened', async () => {
    const { history } = await mount()
    await lands(history, '/workflows/w_new/builder')
  })

  it('goes to the list page when there is no workflow to open', async () => {
    const { history } = await mount('empty')
    await lands(history, '/workflows')
  })

  it('goes to the list page when the list cannot be read', async () => {
    const { history } = await mount('error')
    await lands(history, '/workflows')
  })

  it('renders nothing while the list loads', async () => {
    const { container, history } = await mount()
    expect(container.textContent).toBe('')
    await lands(history, '/workflows/w_new/builder')
  })
})
