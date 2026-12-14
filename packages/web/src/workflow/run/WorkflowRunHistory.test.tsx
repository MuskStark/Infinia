/*
 * Card W5 history acceptance (ui-workflow R26/R27/R29 + the R23 mount):
 * the run history pages through 加载更多 with the previous answer's
 * `nextCursor` (and stops without one), a `cancelled` entry shows no 续跑
 * (R29 — the API still allows it, the UI does not), a terminal step shows
 * its snapshot wall time only when both timestamps exist (R27), and the
 * webhook triggers card sits below 运行历史 (R23). The pagination-specific
 * world lives here; the panel's own acceptance is WorkflowRunPage.test.tsx.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler, type RecordedRequest } from '../../test/chatHarness.js'
import { WorkflowRunPage } from './WorkflowRunPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const nowIso = (): string => new Date().toISOString()

const WORKFLOW = {
  id: 'w_1',
  name: '发布前检查',
  createdAt: nowIso(),
  updatedAt: nowIso(),
  graph: {
    nodes: [
      { id: 'start', type: 'start', inputs: [] },
      { id: 'read', type: 'tool', tool: 'read-file', params: {}, label: '核对版本号' },
      { id: 'save', type: 'tool', tool: 'write-file', params: {}, label: '运行调试' },
    ],
    edges: [],
  },
} as const

/** The failed head run: `save` carries both timestamps (3 s), `read` only the start. */
const RUN_FAILED = (() => {
  const started = new Date()
  return {
    id: 'r_0',
    workflowId: 'w_1',
    status: 'failed' as const,
    trigger: 'schedule' as const,
    steps: [
      { stepId: 'read', status: 'completed' as const, startedAt: started.toISOString() },
      {
        stepId: 'save',
        status: 'failed' as const,
        startedAt: started.toISOString(),
        finishedAt: new Date(started.getTime() + 3000).toISOString(),
      },
    ],
    error: { code: 'STEP_FAILED', message: 'step save: exit 3' },
    startedAt: started.toISOString(),
    finishedAt: new Date(started.getTime() + 5000).toISOString(),
  }
})()

/** The second page's cancelled run — resumable over the API but not the UI. */
const RUN_CANCELLED = {
  id: 'r_c',
  workflowId: 'w_1',
  status: 'cancelled' as const,
  trigger: 'manual' as const,
  steps: [],
  startedAt: nowIso(),
  finishedAt: nowIso(),
}

interface HistoryWorld {
  handler: FetchHandler
  requests: RecordedRequest[]
  /** The cursor of the first page; null = single page (R26). */
  nextCursor: string | null
  /** The second page, served for `?cursor=cur-2`. */
  olderRuns: unknown[]
}

function historyWorld(): HistoryWorld {
  const world: HistoryWorld = {
    handler: () => jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } }),
    requests: [],
    nextCursor: null,
    olderRuns: [RUN_CANCELLED],
  }
  world.handler = (request) => {
    world.requests.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/workflows') {
      return jsonResponse(200, { items: [WORKFLOW], nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1') {
      return jsonResponse(200, WORKFLOW)
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1/runs') {
      if (request.url.searchParams.get('cursor') === 'cur-2') {
        return jsonResponse(200, { items: world.olderRuns, nextCursor: null })
      }
      return jsonResponse(200, { items: [RUN_FAILED], nextCursor: world.nextCursor })
    }
    if (request.method === 'GET' && pathname === '/api/v1/webhooks') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
  return world
}

function renderHistoryPage(world: HistoryWorld): void {
  const fake = createFakeApi(world.handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const detailRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows/$id',
    component: () => <WorkflowRunPage workflowId="w_1" />,
  })
  rootRoute.addChildren([detailRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/workflows/w_1'] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <RouterProvider router={router} />
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>,
  )
}

const stepCard = (stepId: string): HTMLElement => {
  const found = document.querySelector(`[data-part="run-step"][data-step-id="${stepId}"]`)
  if (found === null) throw new Error(`step card not found: ${stepId}`)
  return found as HTMLElement
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  await waitFor(() => {
    expect(predicate()).toBe(true)
  })
}

describe('WorkflowRunPage history pagination and step duration (card W5)', () => {
  it('loads pages through 加载更多 with the cursor, stops without one and keeps 续跑 failed-only (R26/R29)', async () => {
    const world = historyWorld()
    world.nextCursor = 'cur-2'
    renderHistoryPage(world)
    await waitUntil(() => document.querySelector('[data-part="run-history-open"][data-run-id="r_0"]') !== null)
    // A cursor means the button shows; without one it never does.
    expect(document.querySelector('[data-part="run-history-more"]')).not.toBeNull()
    fireEvent.click(document.querySelector('[data-part="run-history-more"]') as HTMLElement)
    await waitUntil(() => document.querySelector('[data-part="run-history-open"][data-run-id="r_c"]') !== null)
    // The history pages ride `limit=20` (the list bar's latest-run fan uses
    // `limit=1` on the same pathname and must not be counted).
    const gets = world.requests.filter(
      (request) =>
        request.method === 'GET' &&
        request.url.pathname === '/api/v1/workflows/w_1/runs' &&
        request.url.search.includes('limit=20'),
    )
    expect(gets.length).toBe(2)
    expect(gets[1]?.url.search).toContain('cursor=cur-2')
    // The last answer carries no cursor: the button is gone.
    expect(document.querySelector('[data-part="run-history-more"]')).toBeNull()
    // R29: the cancelled entry shows no 续跑; the failed one does.
    expect(document.querySelector('[data-part="run-history-resume"][data-run-id="r_c"]')).toBeNull()
    expect(document.querySelector('[data-part="run-history-resume"][data-run-id="r_0"]')).not.toBeNull()
  })

  it('shows no 加载更多 when the first answer has no cursor (R26)', async () => {
    renderHistoryPage(historyWorld())
    await waitUntil(() => document.querySelector('[data-part="run-history-open"][data-run-id="r_0"]') !== null)
    expect(document.querySelector('[data-part="run-history-more"]')).toBeNull()
  })

  it('shows the snapshot wall duration for terminal steps, only with both timestamps (R27)', async () => {
    renderHistoryPage(historyWorld())
    await waitUntil(() => document.querySelector('[data-part="run-history-open"][data-run-id="r_0"]') !== null)
    fireEvent.click(
      document.querySelector('[data-part="run-history-open"][data-run-id="r_0"]') as HTMLElement,
    )
    await waitUntil(() => stepCard('save').getAttribute('data-status') === 'failed')
    // `save` has startedAt + finishedAt 3 s apart → the badge shows the wall time.
    expect(stepCard('save').textContent).toContain('失败 · 3 秒')
    // `read` has only startedAt → the badge stays the bare status word.
    const readBadge = stepCard('read').querySelector('[data-part="run-step-badge"]')
    expect(readBadge?.textContent).toBe('完成')
    // R23: the webhook triggers card sits below 运行历史.
    expect(document.querySelector('[data-part="webhook-card"]')).not.toBeNull()
  })
})
