/*
 * F3.4 acceptance: the schedules page shows the three non-content states
 * (loading, error + retry, empty), lists rows whose rule cells carry the five
 * R9 summary formats, silently refetches on the 15-second tick, toggles
 * through PATCH /schedules/:id, fires through POST /schedules/:id/fire,
 * deletes only after the danger confirm dialog, and surfaces the server's
 * cron problems next to the cron field during creation. The card-W5 edit /
 * delivery acceptance lives in SchedulesPageEdit.test.tsx; the fixtures and
 * the fake server are shared through schedulesHarness.tsx. Fake fetch Api —
 * no network.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { jsonResponse, type FetchHandler } from '../../test/chatHarness.js'
import {
  SCHEDULES,
  WORKFLOWS,
  atTime,
  cleanupScheduleTests,
  renderSchedules,
  scheduleWorld,
  setupScheduleTests,
} from './schedulesHarness.js'

beforeAll(async () => {
  await setupScheduleTests()
})

afterEach(() => {
  cleanupScheduleTests()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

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
    // RouterProvider mounts the route asynchronously; the loading state stays
    // up because the probe promise is held in flight.
    expect(await screen.findByText('正在加载…')).toBeTruthy()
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
        world.requests.some((request) => request.method === 'POST' && request.pathname === '/api/v1/schedules/sc_interval/fire'),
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
