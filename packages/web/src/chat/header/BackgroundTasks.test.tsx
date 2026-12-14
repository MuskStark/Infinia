/*
 * Background-task chip + panel acceptance (specs/web R21/R22, card W3):
 * the chip only exists while a task is running and polls every 3 s (E27/E28),
 * the panel lists rows with status dots and exit codes, the output toggle
 * fetches the last 4000 bytes through the probe + window pair (E29), and
 * Stop calls the API while the row flips to cancelled optimistically (E30).
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundTask } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { jsonResponse } from '../../test/chatHarness.js'
import type { FetchHandler, RecordedRequest } from '../../test/chatHarness.js'
import { hangingJsonResponse, renderWithHeaderProviders } from './harness.js'
import { BackgroundTasks } from './BackgroundTasks.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  if (typeof HTMLElement.prototype.hasPointerCapture !== 'function') {
    HTMLElement.prototype.hasPointerCapture = (): boolean => false
  }
  if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
    HTMLElement.prototype.scrollIntoView = (): void => {}
  }
  if (typeof HTMLElement.prototype.releasePointerCapture !== 'function') {
    HTMLElement.prototype.releasePointerCapture = (): void => {}
  }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const RUNNING: BackgroundTask = {
  taskId: 't_run',
  sessionId: 's_1',
  toolCallId: 'c_1',
  command: 'npm run build',
  status: 'running',
  startedAt: '2026-12-04T08:00:00.000Z',
  outputPath: '/data/tasks/s_1/t_run.log',
  summary: 'running npm run build',
}
const DONE: BackgroundTask = {
  taskId: 't_done',
  sessionId: 's_1',
  toolCallId: 'c_2',
  command: 'printf hi',
  status: 'completed',
  exitCode: 0,
  startedAt: '2026-12-04T07:59:00.000Z',
  endedAt: '2026-12-04T07:59:02.000Z',
  outputPath: '/data/tasks/s_1/t_done.log',
  summary: 'ran printf hi (exit 0)',
}
const FAILED: BackgroundTask = {
  ...DONE,
  taskId: 't_fail',
  command: 'cat missing',
  status: 'failed',
  exitCode: 1,
  summary: 'ran cat missing (exit 1)',
}

const TASKS_URL = '/api/v1/sessions/s_1/tasks'
const OUTPUT_URL = '/api/v1/sessions/s_1/tasks/t_done/output'
const STOP_URL = '/api/v1/sessions/s_1/tasks/t_run/stop'

interface WorldOptions {
  /** `stop` answers 500 instead of the 202 record (failure path, E30). */
  readonly failStop?: boolean
  /** `stop` hangs until the test completes it (optimistic assertion, E30). */
  readonly hangStop?: boolean
}

interface World {
  requests: RecordedRequest[]
  handler: FetchHandler
  /** Completes the hanging stop response (hangStop world only). */
  completeStop: (payload: unknown) => void
  /** Replaces the served task list (the poll sees the new items). */
  setItems: (items: BackgroundTask[]) => void
}

function world(options: WorldOptions = {}, initial: BackgroundTask[] = [RUNNING, DONE]): World {
  let items = initial
  let completeStop: ((payload: unknown) => void) | null = null
  const requests: RecordedRequest[] = []
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === TASKS_URL) {
      return jsonResponse(200, { items, nextCursor: null })
    }
    if (request.method === 'GET' && pathname === OUTPUT_URL) {
      const probe = request.url.searchParams.get('offset') === '0' && request.url.searchParams.get('limit') === '1'
      const view = {
        ...DONE,
        totalBytes: 12_000,
        ...(probe
          ? { offset: 0, text: '', truncated: true }
          : { offset: 8000, text: 'TAIL-OF-THE-BUILD', truncated: false }),
      }
      return jsonResponse(200, view)
    }
    if (request.method === 'POST' && pathname === STOP_URL) {
      if (options.failStop === true) {
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      if (options.hangStop === true) {
        const hanging = hangingJsonResponse(202)
        completeStop = hanging.complete
        return hanging.response
      }
      return jsonResponse(202, {
        ...RUNNING,
        status: 'cancelled',
        endedAt: '2026-12-04T08:01:00.000Z',
        summary: 'stopped npm run build',
      })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
  return {
    requests,
    handler,
    completeStop: (payload) => completeStop?.(payload),
    setItems: (next) => {
      items = next
    },
  }
}

function tasksGets(world_: World): number {
  return world_.requests.filter((request) => request.method === 'GET' && request.url.pathname === TASKS_URL).length
}

function rowOf(taskId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-part="task-row"][data-task-id="${taskId}"]`)
  if (row === null) throw new Error(`task row ${taskId} not rendered`)
  return row
}

async function flush(): Promise<void> {
  await act(async () => {})
}

describe('BackgroundTasks chip (specs/web R21, card W3)', () => {
  it('renders nothing while every task is finished and stops polling (E27)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const world_ = world({}, [DONE, FAILED])
    renderWithHeaderProviders(<BackgroundTasks sessionId="s_1" />, world_.handler)
    await flush()
    // The chip never appears…
    expect(screen.queryByRole('button', { name: /后台任务/ })).toBeNull()
    // …and after several poll windows no further tasks request is made.
    expect(tasksGets(world_)).toBe(1)
    await act(async () => {
      vi.advanceTimersByTime(7000)
    })
    await flush()
    expect(tasksGets(world_)).toBe(1)
  })

  it('shows “2 个后台任务” for two running tasks and keeps polling every 3 s (E28)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const world_ = world({}, [RUNNING, { ...RUNNING, taskId: 't_run_2' }, DONE])
    renderWithHeaderProviders(<BackgroundTasks sessionId="s_1" />, world_.handler)
    expect(await screen.findByRole('button', { name: '2 个后台任务' })).not.toBeNull()
    expect(tasksGets(world_)).toBe(1)
    await act(async () => {
      vi.advanceTimersByTime(3000)
    })
    await waitFor(() => {
      expect(tasksGets(world_)).toBeGreaterThanOrEqual(2)
    })
    await act(async () => {
      vi.advanceTimersByTime(3000)
    })
    await waitFor(() => {
      expect(tasksGets(world_)).toBeGreaterThanOrEqual(3)
    })
  })

  it('drops the chip and stops polling once everything settled (E27 tail)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const world_ = world({}, [RUNNING])
    renderWithHeaderProviders(<BackgroundTasks sessionId="s_1" />, world_.handler)
    expect(await screen.findByRole('button', { name: '1 个后台任务' })).not.toBeNull()
    world_.setItems([{ ...RUNNING, status: 'failed', exitCode: 143 }])
    await act(async () => {
      vi.advanceTimersByTime(3000)
    })
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '1 个后台任务' })).toBeNull()
    })
    const afterSettled = tasksGets(world_)
    await act(async () => {
      vi.advanceTimersByTime(7000)
    })
    await flush()
    expect(tasksGets(world_)).toBe(afterSettled)
  })
})

describe('BackgroundTasks panel (specs/web R22, card W3)', () => {
  async function openPanel(world_: World): Promise<HTMLElement> {
    renderWithHeaderProviders(<BackgroundTasks sessionId="s_1" />, world_.handler)
    fireEvent.click(await screen.findByRole('button', { name: /后台任务/ }))
    return screen.findByRole('region', { name: '后台任务' })
  }

  it('lists rows with command, status dot, and exit code, newest first (E29)', async () => {
    const world_ = world()
    const panel = await openPanel(world_)

    const runningRow = rowOf('t_run')
    expect(runningRow.getAttribute('data-status')).toBe('running')
    expect(runningRow.querySelector('[data-part="task-command"]')?.textContent).toBe('npm run build')
    expect(runningRow.querySelector('[data-part="task-status-dot"]')?.getAttribute('data-status')).toBe('running')
    expect(runningRow.textContent).toContain('运行中')
    expect(runningRow.textContent).not.toContain('退出码')
    expect(runningRow.querySelector('[data-part="task-stop"]')).not.toBeNull()

    const doneRow = rowOf('t_done')
    expect(doneRow.getAttribute('data-status')).toBe('completed')
    expect(doneRow.querySelector('[data-part="task-status-dot"]')?.getAttribute('data-status')).toBe('completed')
    expect(doneRow.textContent).toContain('已完成')
    expect(doneRow.textContent).toContain('退出码 0')
    // A finished row has no Stop button.
    expect(doneRow.querySelector('[data-part="task-stop"]')).toBeNull()

    const rows = [...panel.querySelectorAll('[data-part="task-row"]')]
    expect(rows.map((row) => row.getAttribute('data-task-id'))).toEqual(['t_run', 't_done'])
  })

  it('viewing output fetches the last 4000 bytes through probe + window (E29)', async () => {
    const world_ = world()
    await openPanel(world_)
    const doneRow = rowOf('t_done')
    fireEvent.click(within(doneRow).getByRole('button', { name: '查看输出' }))
    const pre = await screen.findByText('TAIL-OF-THE-BUILD', { selector: '[data-part="task-output"]' })
    expect(pre).not.toBeNull()

    const outputCalls = world_.requests.filter((request) => request.url.pathname === OUTPUT_URL)
    expect(outputCalls).toHaveLength(2)
    expect(outputCalls[0]?.url.searchParams.get('offset')).toBe('0')
    expect(outputCalls[0]?.url.searchParams.get('limit')).toBe('1')
    expect(outputCalls[1]?.url.searchParams.get('offset')).toBe('8000')
    expect(outputCalls[1]?.url.searchParams.get('limit')).toBe('4000')

    // The toggle collapses on the second click.
    fireEvent.click(within(doneRow).getByRole('button', { name: '收起输出' }))
    expect(screen.queryByText('TAIL-OF-THE-BUILD')).toBeNull()
  })
})

describe('BackgroundTasks stop (specs/web R22 / S-15 R45, card W3)', () => {
  it('flips the row to cancelled optimistically and POSTs exactly once (E30)', async () => {
    const world_ = world({ hangStop: true })
    renderWithHeaderProviders(<BackgroundTasks sessionId="s_1" />, world_.handler)
    fireEvent.click(await screen.findByRole('button', { name: /后台任务/ }))
    fireEvent.click(await screen.findByRole('button', { name: '停止' }))
    // The optimistic flip must be visible while the POST is still in flight —
    // waitFor never gets a server answer here, only the local cache patch.
    await waitFor(() => {
      expect(rowOf('t_run').getAttribute('data-status')).toBe('cancelled')
    })
    const stops = world_.requests.filter((request) => request.method === 'POST' && request.url.pathname === STOP_URL)
    expect(stops).toHaveLength(1)

    // The settled re-read carries the server's truth (the registry cancelled
    // the record), so the post-stop refetch keeps the row cancelled.
    world_.setItems([
      { ...RUNNING, status: 'cancelled', endedAt: '2026-12-04T08:01:00.000Z', summary: 'stopped npm run build' },
      DONE,
    ])
    await act(async () => {
      world_.completeStop({
        ...RUNNING,
        status: 'cancelled',
        endedAt: '2026-12-04T08:01:00.000Z',
        summary: 'stopped npm run build',
      })
    })
    await waitFor(() => {
      expect(rowOf('t_run').getAttribute('data-status')).toBe('cancelled')
    })
    expect(world_.requests.filter((request) => request.method === 'POST')).toHaveLength(1)
  })

  it('rolls back to running and toasts when the stop fails (E30 failure)', async () => {
    const world_ = world({ failStop: true })
    renderWithHeaderProviders(<BackgroundTasks sessionId="s_1" />, world_.handler)
    fireEvent.click(await screen.findByRole('button', { name: /后台任务/ }))
    fireEvent.click(await screen.findByRole('button', { name: '停止' }))
    await waitFor(() => {
      expect(screen.getByText('停止失败')).not.toBeNull()
    })
    await waitFor(() => {
      expect(rowOf('t_run').getAttribute('data-status')).toBe('running')
    })
  })
})
