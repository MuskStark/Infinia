/*
 * Shared test world for the schedules-page acceptance files (card F3.4 +
 * card W5): the fixture schedules/workflows, the recording fake-fetch
 * handler (`GET /schedules` with injectable failures, the R19 PATCH merge
 * with the 422 cron-problems branch, `fire`, `delete`, the R20 delivery
 * pages) and the render helper mounting the page inside a memory router —
 * the R25 delivery rows navigate to the run panel, so the page needs a
 * router context. Split out so both acceptance files stay under the
 * 500-line rule.
 */
import { cleanup, render, type RenderResult } from '@testing-library/react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import type { Schedule, Workflow } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, noContentResponse, type FetchHandler } from '../../test/chatHarness.js'
import { SchedulesPage } from './SchedulesPage.js'

/** Installs the jsdom stubs the dialog's Radix Switch needs; call in beforeAll. */
export async function setupScheduleTests(): Promise<void> {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub
  const { initI18n } = await import('../../i18n/index.js')
  await initI18n()
}

export function cleanupScheduleTests(): void {
  cleanup()
}

export const WORKFLOW_BASE = { createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z' } as const

export const WORKFLOWS: Workflow[] = [
  { id: 'w_1', name: '清理临时分支', graph: { nodes: [], edges: [] }, ...WORKFLOW_BASE },
  { id: 'w_2', name: '客户反馈归类', graph: { nodes: [], edges: [] }, ...WORKFLOW_BASE },
]

/** Local-time helpers so the relative summary assertions stay date-independent. */
export const NOW = new Date()
export const atTime = (dayOffset: number, hour: number, minute: number): string => {
  const date = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + dayOffset, hour, minute)
  return date.toISOString()
}

export const SCHEDULES: Schedule[] = [
  {
    id: 'sc_interval',
    name: '清理临时分支',
    trigger: { kind: 'interval', intervalSeconds: 3600 },
    workflowId: 'w_1',
    sandbox: 'read-only',
    enabled: true,
    nextFireAt: atTime(0, 18, 0),
  },
  {
    id: 'sc_cron',
    name: '每日报表',
    trigger: { kind: 'cron', cronExpr: '30 9 * * *' },
    workflowId: 'w_1',
    enabled: true,
    nextFireAt: atTime(1, 9, 30),
  },
  {
    id: 'sc_daily',
    name: '客户反馈归类',
    trigger: { kind: 'daily', time: '09:00' },
    workflowId: 'w_2',
    sandbox: 'workspace-write',
    enabled: true,
    nextFireAt: atTime(1, 9, 0),
  },
  {
    id: 'sc_weekly',
    name: '发布前检查',
    trigger: { kind: 'weekly', time: '08:30', weekday: 1 },
    workflowId: 'w_1',
    enabled: true,
    nextFireAt: atTime(2, 8, 30),
  },
  {
    id: 'sc_once',
    name: '发周报',
    trigger: { kind: 'once', at: atTime(30, 17, 0) },
    workflowId: 'w_2',
    enabled: true,
    nextFireAt: atTime(30, 17, 0),
  },
  {
    id: 'sc_disabled',
    name: '旧任务',
    trigger: { kind: 'interval', intervalSeconds: 600 },
    workflowId: 'w_1',
    enabled: false,
  },
]

export interface RecordedRequest {
  method: string
  pathname: string
  bodyText: string | null
}

export interface ScheduleWorld {
  handler: FetchHandler
  requests: RecordedRequest[]
  schedules: Schedule[]
  /** When > 0, the next GET answers 500 (first-load failure); each attempt consumes one. */
  failGets: () => void
  failCount: () => number
}

export function scheduleWorld(): ScheduleWorld {
  const requests: RecordedRequest[] = []
  const schedules = [...SCHEDULES]
  let failures = 0
  const handler: FetchHandler = (request) => {
    const recorded: RecordedRequest = {
      method: request.method,
      pathname: request.url.pathname,
      bodyText: request.bodyText,
    }
    requests.push(recorded)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/schedules') {
      if (failures > 0) {
        failures -= 1
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      return jsonResponse(200, { items: schedules, nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows') {
      return jsonResponse(200, { items: WORKFLOWS, nextCursor: null })
    }
    if (request.method === 'PATCH' && pathname.startsWith('/api/v1/schedules/')) {
      const id = pathname.split('/')[4]
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Schedule>
      const current = schedules.find((schedule) => schedule.id === id) ?? schedules[0]!
      // R11/R24: an invalid cron expression answers 422 with the segment problems.
      if (body.trigger?.kind === 'cron' && body.trigger.cronExpr === '61 9 * * *') {
        return jsonResponse(422, {
          error: {
            code: 'UNPROCESSABLE_SCHEDULE_INVALID',
            message: 'invalid trigger',
            details: {
              problems: [{ field: 0, message: 'minute must be 0-59' }],
            },
          },
        })
      }
      const updated: Schedule = { ...current, ...body } as Schedule
      const at = schedules.findIndex((schedule) => schedule.id === id)
      if (at >= 0) schedules.splice(at, 1, updated)
      return jsonResponse(200, updated)
    }
    if (request.method === 'GET' && pathname.startsWith('/api/v1/schedules/') && pathname.endsWith('/deliveries')) {
      const id = pathname.split('/')[4]
      if (id === 'sc_missing') {
        return jsonResponse(404, { error: { code: 'SCHEDULE_NOT_FOUND', message: 'no schedule' } })
      }
      const cursor = request.url.searchParams.get('cursor')
      if (cursor === 'cur-2') {
        return jsonResponse(200, {
          items: [{ id: 'sd_3', at: atTime(0, 9, 0), status: 'rejected', reason: 'BUDGET_EXHAUSTED' }],
          nextCursor: null,
        })
      }
      return jsonResponse(200, {
        items: [
          { id: 'sd_1', at: atTime(0, 8, 0), status: 'accepted', runId: 'r_s1' },
          { id: 'sd_2', at: atTime(1, 8, 0), status: 'rejected', reason: 'WORKFLOW_NOT_FOUND' },
        ],
        nextCursor: 'cur-2',
      })
    }
    if (request.method === 'POST' && pathname.startsWith('/api/v1/schedules/') && pathname.endsWith('/fire')) {
      const id = pathname.split('/')[4]
      const schedule = schedules.find((item) => item.id === id) ?? schedules[0]!
      return jsonResponse(202, {
        id: 'r_fired',
        workflowId: schedule.workflowId,
        status: 'running',
        steps: [],
        startedAt: new Date().toISOString(),
      })
    }
    if (request.method === 'DELETE' && pathname.startsWith('/api/v1/schedules/')) {
      const id = pathname.split('/')[4]
      const at = schedules.findIndex((schedule) => schedule.id === id)
      if (at >= 0) schedules.splice(at, 1)
      return noContentResponse()
    }
    if (request.method === 'POST' && pathname === '/api/v1/schedules') {
      const body = JSON.parse(request.bodyText ?? '{}') as {
        name: string
        trigger: Schedule['trigger']
        workflowId: string
        sandbox?: Schedule['sandbox']
        enabled?: boolean
        input?: unknown
      }
      if (body.trigger?.kind === 'cron' && body.trigger.cronExpr === '61 9 * * *') {
        return jsonResponse(400, {
          error: {
            code: 'INVALID_BODY',
            message: 'invalid trigger',
            details: {
              path: 'trigger.cronExpr',
              problems: [
                { field: 0, message: 'minute must be 0-59' },
                { field: 1, message: 'hour must be 0-23' },
              ],
            },
          },
        })
      }
      const created: Schedule = {
        id: 'sc_new',
        name: body.name,
        trigger: body.trigger,
        workflowId: body.workflowId,
        ...(body.sandbox !== undefined ? { sandbox: body.sandbox } : {}),
        enabled: body.enabled ?? true,
      }
      schedules.push(created)
      return jsonResponse(201, created)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return {
    handler,
    requests,
    schedules,
    failGets: () => {
      failures = Math.max(failures, 1)
    },
    failCount: () => failures,
  }
}

/** Mounts the page inside a memory router (the delivery rows navigate). */
export function renderSchedules(handler: FetchHandler): RenderResult {
  const fake = createFakeApi(handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const schedulesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/schedules',
    component: () => <SchedulesPage />,
  })
  rootRoute.addChildren([schedulesRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/schedules'] }),
  })
  const tree: ReactNode = (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <RouterProvider router={router} />
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>
  )
  return render(tree)
}
