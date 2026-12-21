/*
 * Builder Runs panel acceptance (card E4): the status chip with spinner and
 * elapsed time, the steps in order with status badges and durations, the
 * collapsible step result (with the truncation tag), the inline approval card
 * resolving through POST /approvals/:id, Cancel while active and Run again
 * when finished, the failure alert, the history rows with Resume on failed
 * and Load more, the Schedules & Webhooks footer link, and the empty state.
 * Fake fetch Api — no network.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import i18next from 'i18next'
import type { Run, Workflow } from '@infinia/v2-protocol'
import { ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../../../i18n/index.js'
import builderRunZh from '../../../i18n/locales/segments/workflowBuilderRun-zh.js'
import { createFakeApi, jsonResponse, noContentResponse, type FetchHandler, type RecordedRequest } from '../../../test/chatHarness.js'
import type { RunLiveState } from '../../run/useRunLive.js'
import { runLiveFromSnapshot } from '../../run/useRunLive.js'
import RunsPanel from './RunsPanel.js'
import type { BuilderContext, RunsPanelProps } from '../contracts.js'

beforeAll(async () => {
  await initI18n()
  // The builder segments merge through E2's aggregator; registering the pair
  // here keeps the panel's copy available in either integration state.
  i18next.addResourceBundle('zh', 'translation', builderRunZh, true, true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const STARTED = '2026-12-14T10:00:00Z'

const WORKFLOW: Workflow = {
  id: 'w_1',
  name: '发布前检查',
  graph: {
    nodes: [
      { id: 'start', type: 'start', inputs: [] },
      { id: 'read', type: 'tool', tool: 'read-file', params: {}, label: '核对版本号' },
      { id: 'save', type: 'tool', tool: 'write-file', params: {} },
      { id: 'pack', type: 'llm', prompt: '总结' },
    ],
    edges: [],
  },
  createdAt: STARTED,
  updatedAt: STARTED,
}

const RUN_1: Run = {
  id: 'r_1',
  workflowId: 'w_1',
  status: 'running',
  trigger: 'manual',
  steps: [
    { stepId: 'read', status: 'completed' },
    { stepId: 'save', status: 'running' },
    { stepId: 'pack', status: 'pending' },
  ],
  startedAt: STARTED,
}

const RUN_0: Run = {
  id: 'r_0',
  workflowId: 'w_1',
  status: 'failed',
  trigger: 'schedule',
  steps: [
    { stepId: 'read', status: 'completed' },
    { stepId: 'save', status: 'failed' },
  ],
  error: { code: 'STEP_FAILED', message: 'step save: exit 3' },
  startedAt: '2026-12-13T09:00:00Z',
  finishedAt: '2026-12-13T09:01:00Z',
}

const NOW = Date.now()

/** The live fold of r_1: read done, save running, pack waiting. */
function liveRunning(): RunLiveState {
  const live = runLiveFromSnapshot(RUN_1, NOW)
  live.steps.read = { status: 'completed', output: { content: 'ok' }, startedAtMs: NOW - 10_000, durationMs: 2_000 }
  live.steps.save = { status: 'running', output: undefined, startedAtMs: NOW - 5_000, durationMs: null }
  return live
}

function liveAwaiting(): RunLiveState {
  const live = liveRunning()
  return {
    ...live,
    status: 'awaiting-approval',
    currentStep: 'save',
    approvals: [
      {
        approvalId: 'a_1',
        title: 'Run command',
        command: './deploy.sh',
        reason: 'execute needs approval',
        options: ['deny', 'allow-once', 'allow-always'],
      },
    ],
  }
}

function liveCompleted(): RunLiveState {
  const live = runLiveFromSnapshot({ ...RUN_1, status: 'completed' }, NOW)
  live.status = 'completed'
  live.currentStep = null
  return live
}

function liveFailed(): RunLiveState {
  const live = runLiveFromSnapshot({ ...RUN_1, status: 'failed', error: { code: 'STEP_FAILED', message: 'step save: exit 3' } }, NOW)
  live.status = 'failed'
  live.currentStep = null
  live.error = { code: 'STEP_FAILED', message: 'step save: exit 3' }
  return live
}

interface PanelWorld {
  requests: RecordedRequest[]
  onStartRun: () => void
  onCancelRun: (runId: string) => void
  onResume: (runId: string) => void
  onWatch: (runId: string) => void
  onLoadMoreHistory: () => void
  onOpenTriggers: () => void
}

function mountPanel(
  overrides: {
    live?: RunLiveState | null
    liveRunId?: string | null
    history?: Run[]
    hasMoreHistory?: boolean
    canCancel?: boolean
    onRun?: FetchHandler
  } = {},
): PanelWorld {
  const handler: FetchHandler =
    overrides.onRun ??
    ((request) => {
      if (request.method === 'POST' && request.url.pathname === '/api/v1/approvals/a_1') {
        return jsonResponse(200, {
          id: 'a_1',
          sessionId: 'r_1',
          turnId: null,
          callId: 'c_1',
          title: 'Run command',
          command: './deploy.sh',
          reason: 'execute needs approval',
          options: ['allow-once', 'allow-always', 'deny'],
          decision: 'allow-once',
          by: 'user',
          resolvedAt: '2026-12-14T10:00:05Z',
        })
      }
      if (request.method === 'POST' && request.url.pathname.endsWith('/cancel')) {
        return noContentResponse()
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
    })
  const fake = createFakeApi(handler)
  const ctx: BuilderContext = {
    api: fake.api,
    catalog: [],
    validation: { valid: true, errors: [] },
    runStates: new Map(),
  }
  const world: PanelWorld = {
    requests: fake.requests,
    onStartRun: vi.fn(),
    onCancelRun: vi.fn(),
    onResume: vi.fn(),
    onWatch: vi.fn(),
    onLoadMoreHistory: vi.fn(),
    onOpenTriggers: vi.fn(),
  }
  const props: RunsPanelProps = {
    ctx,
    workflow: WORKFLOW,
    live: overrides.live ?? null,
    liveRunId: overrides.liveRunId ?? null,
    history: overrides.history ?? [],
    historyLoading: false,
    hasMoreHistory: overrides.hasMoreHistory ?? false,
    canCancel: overrides.canCancel ?? true,
    onStartRun: world.onStartRun,
    onCancelRun: world.onCancelRun,
    onResume: world.onResume,
    onWatch: world.onWatch,
    onLoadMoreHistory: world.onLoadMoreHistory,
    onOpenTriggers: world.onOpenTriggers,
    onClose: vi.fn(),
  }
  render(
    <ToastHost labels={{ close: '关闭' }}>
      <RunsPanel {...props} />
    </ToastHost>,
  )
  return world
}

describe('RunsPanel (E4)', () => {
  it('shows the running chip with elapsed time, the steps in order with badges and durations, and Cancel', () => {
    mountPanel({ live: liveRunning(), liveRunId: 'r_1', history: [RUN_1, RUN_0] })
    const chip = document.querySelector('[data-part="runs-status-chip"]')
    expect(chip?.getAttribute('data-status')).toBe('running')
    expect(chip?.textContent).toContain('进行中')
    expect(chip?.querySelector('span[aria-hidden]')).toBeTruthy()
    expect(document.querySelector('[data-part="runs-elapsed"]')?.textContent).toMatch(/秒$/)

    const rows = document.querySelectorAll('[data-part="panel-step"]')
    expect(rows.length).toBe(3)
    expect([...rows].map((row) => row.getAttribute('data-step-id'))).toEqual(['read', 'save', 'pack'])
    expect(rows[0]?.getAttribute('data-status')).toBe('completed')
    expect(rows[0]?.querySelector('[data-part="panel-step-badge"]')?.getAttribute('data-status')).toBe('completed')
    expect(rows[0]?.textContent).toContain('核对版本号')
    expect(rows[0]?.querySelector('[data-part="panel-step-duration"]')?.textContent).toBe('2 秒')
    // A tool node without a label falls back to its tool name; an llm node to the kind name.
    expect(rows[1]?.textContent).toContain('write-file')
    expect(rows[2]?.textContent).toContain('AI 生成')
    expect(rows[2]?.getAttribute('data-status')).toBe('pending')

    expect(screen.getByRole('button', { name: '取消运行' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '再次运行' })).toBeNull()
  })

  it('collapses the step result and tags the truncated output', () => {
    mountPanel({ live: liveRunning(), liveRunId: 'r_1', history: [RUN_1] })
    expect(document.querySelector('[data-part="panel-step-result"]')).toBeNull()
    fireEvent.click(document.querySelector('[data-part="panel-step-toggle"][data-step-id="read"]') as HTMLElement)
    expect(document.querySelector('[data-part="panel-step-result"][data-step-id="read"]')?.textContent).toContain(
      '{"content":"ok"}',
    )
  })

  it('tags output cut at the 16 KB limit', () => {
    const live = liveRunning()
    live.steps.read = {
      status: 'completed',
      output: 'z'.repeat(16 * 1024 + 1),
      startedAtMs: NOW - 10_000,
      durationMs: 2_000,
    }
    mountPanel({ live, liveRunId: 'r_1', history: [RUN_1] })
    fireEvent.click(document.querySelector('[data-part="panel-step-toggle"][data-step-id="read"]') as HTMLElement)
    expect(document.querySelector('[data-part="panel-step-result-truncated"]')?.textContent).toContain('结果已截断')
  })

  it('renders the approval card inline on the paused step and resolves it through the API', async () => {
    const world = mountPanel({ live: liveAwaiting(), liveRunId: 'r_1', history: [RUN_1] })
    const chip = document.querySelector('[data-part="runs-status-chip"]')
    expect(chip?.getAttribute('data-status')).toBe('awaiting-approval')
    expect(chip?.textContent).toContain('待批准')
    const saveStep = document.querySelector('[data-part="panel-step"][data-step-id="save"]')
    expect(saveStep?.querySelector('[data-part="approval-card"]')).toBeTruthy()
    const allow = document.querySelector('[data-part="approval-actions"] [data-decision="allow-once"]') as HTMLElement
    fireEvent.click(allow)
    await waitFor(() => {
      const post = world.requests.find((request) => request.method === 'POST' && request.url.pathname === '/api/v1/approvals/a_1')
      expect(post?.bodyText).toContain('allow-once')
    })
  })

  it('cancels the active run through the shell callback', () => {
    const world = mountPanel({ live: liveRunning(), liveRunId: 'r_1', history: [RUN_1] })
    fireEvent.click(screen.getByRole('button', { name: '取消运行' }))
    expect(world.onCancelRun).toHaveBeenCalledWith('r_1')
  })

  it('hides Cancel without the canCancel allowance', () => {
    mountPanel({ live: liveRunning(), liveRunId: 'r_1', history: [RUN_1], canCancel: false })
    expect(screen.queryByRole('button', { name: '取消运行' })).toBeNull()
  })

  it('offers Run again on a finished run with the completed duration line', () => {
    const live = liveCompleted()
    const finished: Run = { ...RUN_1, status: 'completed', startedAt: STARTED, finishedAt: '2026-12-14T10:00:08Z' }
    const world = mountPanel({ live, liveRunId: 'r_1', history: [finished] })
    expect(screen.getByText('已完成，耗时 8 秒')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '取消运行' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '再次运行' }))
    expect(world.onStartRun).toHaveBeenCalledTimes(1)
  })

  it('alerts the run error when failed', () => {
    mountPanel({ live: liveFailed(), liveRunId: 'r_1', history: [RUN_1] })
    expect(document.querySelector('[data-part="runs-error"]')?.textContent).toContain('STEP_FAILED')
    expect(document.querySelector('[data-part="runs-error"]')?.textContent).toContain('step save: exit 3')
  })

  it('lists the history rows with Resume on failed, watch, and Load more', () => {
    const world = mountPanel({ live: liveRunning(), liveRunId: 'r_1', history: [RUN_1, RUN_0], hasMoreHistory: true })
    const rows = document.querySelectorAll('[data-part="run-history-open"]')
    expect(rows.length).toBe(2)
    fireEvent.click(document.querySelector('[data-part="run-history-open"][data-run-id="r_0"]') as HTMLElement)
    expect(world.onWatch).toHaveBeenCalledWith('r_0')
    fireEvent.click(document.querySelector('[data-part="run-history-resume"][data-run-id="r_0"]') as HTMLElement)
    expect(world.onResume).toHaveBeenCalledWith('r_0')
    expect(document.querySelector('[data-part="run-history-resume"][data-run-id="r_1"]')).toBeNull()
    fireEvent.click(document.querySelector('[data-part="run-history-more"]') as HTMLElement)
    expect(world.onLoadMoreHistory).toHaveBeenCalledTimes(1)
  })

  it('links to the triggers page', () => {
    const world = mountPanel({ live: null, liveRunId: null, history: [] })
    fireEvent.click(screen.getByRole('button', { name: '定时与 Webhook' }))
    expect(world.onOpenTriggers).toHaveBeenCalledTimes(1)
  })

  it('shows the empty state before the first run', () => {
    mountPanel({ live: null, liveRunId: null, history: [] })
    expect(screen.getByText('还没有运行——开始一次测试运行。')).toBeTruthy()
    expect(document.querySelector('[data-part="runs-status-chip"]')).toBeNull()
  })
})
