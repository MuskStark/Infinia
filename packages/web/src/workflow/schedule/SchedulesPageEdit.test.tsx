/*
 * Card W5 schedules acceptance (ui-workflow R24/R25): the row's 编辑 opens
 * the same dialog prefilled and PATCHes only the changed fields (R19
 * partial update), the save button stays disabled while nothing differs, a
 * past `once` time is refused client-side before any request (R24), the
 * 422 problem list renders in the edit dialog like in creation (R11), and
 * the row's 投递记录 expands the delivery ledger with a cursor-driven
 * 加载更多 (R25). Fixtures and the fake server come from
 * schedulesHarness.tsx; fake fetch Api — no network.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { cleanupScheduleTests, renderSchedules, scheduleWorld, setupScheduleTests } from './schedulesHarness.js'

beforeAll(async () => {
  await setupScheduleTests()
})

afterEach(cleanupScheduleTests)

describe('SchedulesPage edit and deliveries (card W5 · R24/R25)', () => {
  it('opens the prefilled edit dialog and PATCHes only the changed fields (R24)', async () => {
    const world = scheduleWorld()
    renderSchedules(world.handler)
    await screen.findAllByText('清理临时分支')
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]!)
    // The same dialog in edit mode, prefilled with the row's values.
    expect(await screen.findByText('编辑定时任务')).toBeTruthy()
    const name = screen.getByLabelText('名称') as HTMLInputElement
    expect(name.value).toBe('清理临时分支')
    const workflow = screen.getByLabelText('工作流') as HTMLSelectElement
    expect(workflow.value).toBe('w_1')
    expect((screen.getByLabelText('间隔分钟数') as HTMLInputElement).value).toBe('60')
    // The save button starts disabled (nothing changed yet — R24 diff semantics).
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(name, { target: { value: '清理临时分支 v2' } })
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    await waitFor(() => {
      expect(
        world.requests.some(
          (request) => request.method === 'PATCH' && request.pathname === '/api/v1/schedules/sc_interval',
        ),
      ).toBe(true)
    })
    const patch = world.requests.find(
      (request) => request.method === 'PATCH' && request.pathname === '/api/v1/schedules/sc_interval',
    )
    // Only the changed field rides the PATCH body (R19 partial update).
    expect(JSON.parse(patch?.bodyText ?? '{}')).toEqual({ name: '清理临时分支 v2' })
    expect(await screen.findByText('定时任务已更新')).toBeTruthy()
    // The refreshed list shows the new name.
    expect(await screen.findByText('清理临时分支 v2')).toBeTruthy()
  })

  it('refuses a past once time client-side before any request (R24)', async () => {
    const world = scheduleWorld()
    renderSchedules(world.handler)
    await screen.findAllByText('发周报')
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[4]!)
    expect(await screen.findByText('编辑定时任务')).toBeTruthy()
    const at = screen.getByLabelText('触发时间') as HTMLInputElement
    // Prefilled with the schedule's own future time, local datetime-local shape.
    expect(at.value).not.toBe('')
    fireEvent.change(at, { target: { value: '2020-01-01T10:00' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(screen.getByText('触发时间不能是过去的时间。')).toBeTruthy()
    expect(
      world.requests.some((request) => request.method === 'PATCH' && request.pathname === '/api/v1/schedules/sc_once'),
    ).toBe(false)
  })

  it('shows the 422 problem list in edit mode like creation does (R11/R24)', async () => {
    const world = scheduleWorld()
    renderSchedules(world.handler)
    await screen.findAllByText('每日报表')
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[1]!)
    expect(await screen.findByText('编辑定时任务')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('cron 表达式（五段）'), { target: { value: '61 9 * * *' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('第 1 段：minute must be 0-59')).toBeTruthy()
    // The dialog stays open; the PATCH went out and was refused.
    expect(
      world.requests.some((request) => request.method === 'PATCH' && request.pathname === '/api/v1/schedules/sc_cron'),
    ).toBe(true)
    expect(screen.getByText('编辑定时任务')).toBeTruthy()
  })

  it('expands the per-row delivery records with a cursor-driven 加载更多 (R25)', async () => {
    const world = scheduleWorld()
    renderSchedules(world.handler)
    await screen.findAllByText('清理临时分支')
    fireEvent.click(screen.getAllByRole('button', { name: '投递记录' })[0]!)
    expect(await screen.findByText('WORKFLOW_NOT_FOUND')).toBeTruthy()
    expect(screen.getByText('已接受')).toBeTruthy()
    const first = world.requests.find(
      (request) => request.method === 'GET' && request.pathname === '/api/v1/schedules/sc_interval/deliveries',
    )
    expect(first !== undefined).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    await waitFor(() => {
      const gets = world.requests.filter(
        (request) => request.method === 'GET' && request.pathname === '/api/v1/schedules/sc_interval/deliveries',
      )
      expect(gets.length).toBe(2)
    })
    expect(await screen.findByText('BUDGET_EXHAUSTED')).toBeTruthy()
    // The last page has no cursor: the button disappears.
    expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
  })
})
