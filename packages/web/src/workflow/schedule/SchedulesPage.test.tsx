/*
 * F3.4 acceptance: the schedules page shows the three non-content states
 * (loading, error + retry, empty), lists rows whose rule cells carry the five
 * R9 summary formats, silently refetches on the 15-second tick, toggles
 * through PATCH /schedules/:id, fires through POST /schedules/:id/fire,
 * deletes only after the danger confirm dialog, and surfaces the server's
 * cron problems next to the cron field during creation. Fake fetch Api —
 * no network.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Schedule, Workflow } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, noContentResponse, type FetchHandler } from '../../test/chatHarness.js'
import { SchedulesPage } from './SchedulesPage.js'

beforeAll(async () => {
  // jsdom lacks ResizeObserver; the create dialog's Radix Switch measures its
  // trigger through one.
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub
  await initI18n()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const WORKFLOW_BASE = { createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z' } as const

const WORKFLOWS: Workflow[] = [
  { id: 'w_1', name: '清理临时分支', graph: { nodes: [], edges: [] }, ...WORKFLOW_BASE },
  { id: 'w_2', name: '客户反馈归类', graph: { nodes: [], edges: [] }, ...WORKFLOW_BASE },
]

/** Local-time helpers so the relative summary assertions stay date-independent. */
const NOW = new Date()
const atTime = (dayOffset: number, hour: number, minute: number): string => {
  const date = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + dayOffset, hour, minute)
  return date.toISOString()
}

const SCHEDULES: Schedule[] = [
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

interface RecordedRequest {
  method: string
  pathname: string
  bodyText: string | null
}

interface ScheduleWorld {
  handler: FetchHandler
  requests: RecordedRequest[]
  schedules: Schedule[]
  /** When > 0, the next GET answers 500 (first-load failure); each attempt consumes one. */
  failGets: () => void
  failCount: () => number
}

function scheduleWorld(): ScheduleWorld {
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
      const body = JSON.parse(request.bodyText ?? '{}') as { enabled?: boolean }
      const current = schedules.find((schedule) => schedule.id === id) ?? schedules[0]!
      return jsonResponse(200, { ...current, enabled: body.enabled ?? current.enabled })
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

function renderSchedules(handler: FetchHandler): RenderResult {
  const fake = createFakeApi(handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const tree: ReactNode = (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <SchedulesPage />
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>
  )
  return render(tree)
}

describe('SchedulesPage (F3.4)', () => {
  it('shows the loading state first, then the empty state (R14)', async () => {
    let resolveGet: (response: Response) => void = () => {}
    const handler: FetchHandler = (request) => {
      if (request.method === 'GET' && request.url.pathname === '/api/v1/schedules') {
        return new Promise<Response>((resolve) => {
          resolveGet = resolve
        })
      }
      if (request.method === 'GET' && request.url.pathname === '/api/v1/workflows') {
        return jsonResponse(200, { items: WORKFLOWS, nextCursor: null })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    renderSchedules(handler)
    expect(screen.getByText('正在加载…')).toBeTruthy()
    expect(screen.queryByText('还没有定时任务')).toBeNull()
    await act(async () => {
      resolveGet(jsonResponse(200, { items: [], nextCursor: null }))
    })
    expect(await screen.findByText('还没有定时任务')).toBeTruthy()
    expect(screen.getAllByText('新建定时任务').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('正在加载…')).toBeNull()
  })

  it('shows the error state with retry after a failed load (E15)', async () => {
    const world = scheduleWorld()
    world.failGets()
    renderSchedules(world.handler)
    expect(await screen.findByText('加载失败')).toBeTruthy()
    expect(screen.queryByText('清理临时分支')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findAllByText('清理临时分支')).toBeTruthy()
    expect(screen.queryByText('加载失败')).toBeNull()
  })

  it('lists rows carrying the five R9 rule summaries and the disabled label', async () => {
    const view = renderSchedules(scheduleWorld().handler)
    expect(await screen.findAllByText('清理临时分支')).toBeTruthy()
    const ruleTexts = Array.from(view.container.querySelectorAll('[data-part="schedule-rule"]')).map(
      (cell) => cell.textContent,
    )
    const once = new Date(atTime(30, 17, 0))
    const onceSummary = `${once.getMonth() + 1}月${once.getDate()}日 17:00 执行一次`
    expect(ruleTexts).toEqual([
      '每 60 分钟',
      'cron 30 9 * * *',
      '每天 09:00',
      '每周一 08:30',
      onceSummary,
      '每 10 分钟',
    ])
    expect(screen.getByText('已停用')).toBeTruthy()
    // workflow names resolve through GET /workflows (one row name + two workflow cells)
    expect(screen.getAllByText('客户反馈归类').length).toBe(3)
  })

  it('silently refetches on the 15-second tick (E12)', async () => {
    // Fake the clock from the start (with auto-advancing so promises still
    // settle) — the interval must be scheduled against the fake clock, or a
    // real 15 s timer could never be fast-forwarded.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const world = scheduleWorld()
    const view = renderSchedules(world.handler)
    await screen.findAllByText('清理临时分支')
    const gets = (): number =>
      world.requests.filter((request) => request.method === 'GET' && request.pathname === '/api/v1/schedules').length
    expect(gets()).toBe(1)
    await act(async () => {
      vi.advanceTimersByTime(15000)
    })
    await waitFor(() => {
      expect(gets()).toBeGreaterThan(1)
    })
    // the list stays mounted — no loading flash (R12)
    expect(view.container.querySelectorAll('[data-part="schedules-loading"]').length).toBe(0)
    expect(view.container.querySelectorAll('[data-part="schedule-row"]').length).toBe(SCHEDULES.length)
  })

  it('toggles enable state through PATCH /schedules/:id', async () => {
    const world = scheduleWorld()
    renderSchedules(world.handler)
    const toggle = await screen.findByRole('switch', { name: '启用或停用 清理临时分支' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false')
    })
    const patch = world.requests.find((request) => request.method === 'PATCH')
    expect(patch?.pathname).toBe('/api/v1/schedules/sc_interval')
    expect(JSON.parse(patch?.bodyText ?? '{}')).toEqual({ enabled: false })
  })

  it('fires a schedule immediately through POST /schedules/:id/fire (E16)', async () => {
    const world = scheduleWorld()
    renderSchedules(world.handler)
    await screen.findAllByText('清理临时分支')
    fireEvent.click(screen.getAllByRole('button', { name: '立即触发' })[0]!)
    await waitFor(() => {
      expect(
        world.requests.some(
          (request) => request.method === 'POST' && request.pathname === '/api/v1/schedules/sc_interval/fire',
        ),
      ).toBe(true)
    })
    expect(await screen.findByText('已触发「清理临时分支」')).toBeTruthy()
  })

  it('deletes only after the danger confirm dialog (E14)', async () => {
    const world = scheduleWorld()
    const view = renderSchedules(world.handler)
    await screen.findAllByText('清理临时分支')
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]!)
    expect(await screen.findByText(/将删除「清理临时分支」/)).toBeTruthy()
    // cancelling leaves the list untouched
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByText(/将删除「清理临时分支」/)).toBeNull()
    })
    expect(world.requests.some((request) => request.method === 'DELETE')).toBe(false)
    // confirming deletes through DELETE /schedules/:id and drops the row
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]!)
    await screen.findByText(/将删除「清理临时分支」/)
    const deletes = screen.getAllByRole('button', { name: '删除' })
    fireEvent.click(deletes[deletes.length - 1]!)
    await waitFor(() => {
      expect(
        world.requests.some(
          (request) => request.method === 'DELETE' && request.pathname === '/api/v1/schedules/sc_interval',
        ),
      ).toBe(true)
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-schedule-id="sc_interval"]')).toBeNull()
    })
    expect(await screen.findByText('已删除「清理临时分支」')).toBeTruthy()
  })

  it('creates a cron schedule, listing server problems while invalid (E13)', async () => {
    const world = scheduleWorld()
    renderSchedules(world.handler)
    await screen.findAllByText('清理临时分支')
    fireEvent.click(screen.getAllByRole('button', { name: '新建定时任务' })[0]!)
    expect(await screen.findByText('到点后按选定的工作流和沙箱级别自动运行。')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '每日报表' } })
    fireEvent.change(screen.getByLabelText('工作流'), { target: { value: 'w_1' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Cron' }))
    const cronInput = screen.getByLabelText('cron 表达式（五段）') as HTMLInputElement
    // not five segments: the client-side shape check fires without a request
    fireEvent.change(cronInput, { target: { value: '* * *' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(world.requests.some((request) => request.method === 'POST' && request.pathname === '/api/v1/schedules')).toBe(false)
    expect(screen.getByText('cron 表达式须为空白分隔的 5 段。')).toBeTruthy()
    // five segments but out of bounds: the server's problems list renders per segment
    fireEvent.change(cronInput, { target: { value: '61 9 * * *' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(await screen.findByText('第 1 段：minute must be 0-59')).toBeTruthy()
    expect(screen.getByText('第 2 段：hour must be 0-23')).toBeTruthy()
    // the dialog stays open: header button + dialog title still both present
    expect(screen.getAllByText('新建定时任务').length).toBeGreaterThanOrEqual(2)
    // fixed expression: 201, dialog closes, the refreshed list gains the row
    fireEvent.change(cronInput, { target: { value: '30 9 * * *' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    const posts = world.requests.filter(
      (request) => request.method === 'POST' && request.pathname === '/api/v1/schedules',
    )
    const post = posts[posts.length - 1]
    expect(JSON.parse(post?.bodyText ?? '{}')).toMatchObject({
      name: '每日报表',
      workflowId: 'w_1',
      trigger: { kind: 'cron', cronExpr: '30 9 * * *' },
      enabled: true,
    })
    // the refreshed list gains the created row (second `cron 30 9 * * *` cell)
    await waitFor(() => {
      expect(screen.getAllByText('cron 30 9 * * *').length).toBe(2)
    })
    await waitFor(() => {
      expect(screen.queryByText('到点后按选定的工作流和沙箱级别自动运行。')).toBeNull()
    })
  })
})
