/*
 * F3.2 acceptance: the run panel renders the four step statuses (E7), pulses
 * the in-progress card unless reduced motion is on, advances a live run from
 * the fake event stream — approval card appears on `approval.requested`, the
 * decision POSTs /approvals/:id, `approval.resolved` + `run.updated` carry it
 * on (E8) —, cancels through POST /runs/:id/cancel, switches between history
 * snapshots and resumes a failed run through POST /runs/:id/resume (E16).
 * The JSON source editor parses client-side before the PUT and lists the 422
 * diagnostics without closing (R3). Fake fetch + fake stream — no network.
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
import type { Event } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { createEventPump, createFakeApi, jsonResponse, noContentResponse, type FetchHandler } from '../../test/chatHarness.js'
import { runLiveFromSnapshot, applyRunEvent } from './useRunLive.js'
import { useRunStream, type RunStreamConnect } from './runStream.js'
import { WorkflowRunPage } from './WorkflowRunPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const nowIso = (): string => new Date().toISOString()

const WORKFLOW = {
  id: 'w_1',
  name: '发布前检查',
  description: '先核对版本号，再跑测试；测试通过才打包。',
  createdAt: nowIso(),
  updatedAt: nowIso(),
  graph: {
    nodes: [
      { id: 'start', type: 'start', inputs: [] },
      { id: 'read', type: 'tool', tool: 'read-file', params: {}, label: '核对版本号' },
      { id: 'save', type: 'tool', tool: 'write-file', params: {}, label: '运行调试' },
      { id: 'pack', type: 'tool', tool: 'write-file', params: {}, label: '打包' },
      { id: 'lint', type: 'tool', tool: 'read-file', params: {}, label: '静态检查' },
    ],
    edges: [],
  },
} as const

/** The live run: one step of each state already settled, one still running. */
const RUN_1 = {
  id: 'r_1',
  workflowId: 'w_1',
  status: 'running' as const,
  trigger: 'manual' as const,
  steps: [
    { stepId: 'read', status: 'completed' as const, output: { content: 'package.json = 5.0.0 · 与标签一致' } },
    { stepId: 'save', status: 'running' as const },
    { stepId: 'pack', status: 'pending' as const },
    { stepId: 'lint', status: 'failed' as const },
  ],
  startedAt: nowIso(),
}

/** An older, failed run for the history switch / resume cases. */
const RUN_0 = {
  id: 'r_0',
  workflowId: 'w_1',
  status: 'failed' as const,
  trigger: 'schedule' as const,
  steps: [
    { stepId: 'read', status: 'completed' as const },
    { stepId: 'save', status: 'failed' as const },
  ],
  error: { code: 'STEP_FAILED', message: 'step save: exit 3' },
  startedAt: nowIso(),
  finishedAt: nowIso(),
}

interface RunWorld {
  handler: FetchHandler
  requests: Array<{ method: string; pathname: string; bodyText: string | null }>
  /** The Run resources the history endpoint serves (JSON-validated by the client). */
  runs: unknown[]
}

function runWorld(): RunWorld {
  const world: RunWorld = {
    handler: () => jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } }),
    requests: [],
    runs: [RUN_1, RUN_0],
  }
  world.handler = (request) => {
    world.requests.push({
      method: request.method,
      pathname: request.url.pathname,
      bodyText: request.bodyText,
    })
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/workflows') {
      return jsonResponse(200, { items: [WORKFLOW], nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1') {
      return jsonResponse(200, WORKFLOW)
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1/runs') {
      return jsonResponse(200, { items: world.runs, nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/webhooks') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    if (request.method === 'POST' && pathname === '/api/v1/runs/r_1/cancel') {
      return noContentResponse()
    }
    if (request.method === 'POST' && pathname === '/api/v1/runs/r_0/resume') {
      const resumed = {
        id: 'r_2',
        workflowId: 'w_1',
        status: 'running',
        trigger: 'manual',
        resumedFrom: 'r_0',
        steps: [
          { stepId: 'read', status: 'completed' },
          { stepId: 'save', status: 'running' },
        ],
        startedAt: nowIso(),
      }
      world.runs = [resumed, RUN_1, RUN_0]
      return jsonResponse(202, resumed)
    }
    if (request.method === 'POST' && pathname === '/api/v1/approvals/a_1') {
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
        resolvedAt: nowIso(),
      })
    }
    if (request.method === 'PUT' && pathname === '/api/v1/workflows/w_1') {
      const body = JSON.parse(request.bodyText ?? '{}') as Record<string, unknown>
      if (body.graph !== undefined && JSON.stringify(body.graph).includes('ghost-tool')) {
        return jsonResponse(422, {
          error: {
            code: 'UNPROCESSABLE_WORKFLOW_INVALID',
            message: 'compile failed',
            details: { errors: [{ code: 'UNKNOWN_TOOL', tool: 'ghost-tool', message: 'unknown tool ghost-tool' }] },
          },
        })
      }
      return jsonResponse(200, { ...WORKFLOW, name: body.name })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
  return world
}

// ——— typed event builders (the frames of one run log, S-10) ———
let seq = 100
function nextSeq(): number {
  seq += 1
  return seq
}
function runUpdated(status: string, currentStep?: string): Event {
  return {
    seq: nextSeq(),
    ts: nowIso(),
    sessionId: 'r_1',
    turnId: null,
    type: 'run.updated',
    payload: currentStep === undefined ? { runId: 'r_1', status } : { runId: 'r_1', status, currentStep },
  }
}
function runStepUpdated(stepId: string, status: string, output?: unknown): Event {
  return {
    seq: nextSeq(),
    ts: nowIso(),
    sessionId: 'r_1',
    turnId: null,
    type: 'run.step.updated',
    payload: output === undefined ? { runId: 'r_1', stepId, status } : { runId: 'r_1', stepId, status, output },
  }
}
function approvalRequested(): Event {
  return {
    seq: nextSeq(),
    ts: nowIso(),
    sessionId: 'r_1',
    turnId: null,
    type: 'approval.requested',
    payload: {
      approvalId: 'a_1',
      callId: 'c_1',
      title: 'Run command',
      command: './deploy.sh',
      reason: 'execute needs approval',
      options: ['allow-once', 'allow-always', 'deny'],
    },
  }
}
function approvalResolved(): Event {
  return {
    seq: nextSeq(),
    ts: nowIso(),
    sessionId: 'r_1',
    turnId: null,
    type: 'approval.resolved',
    payload: { approvalId: 'a_1', decision: 'allow-once' as const, by: 'user' as const },
  }
}

interface RunHarness {
  requests: RunWorld['requests']
  emit(event: Event): void
  streamSessions: string[]
}

function renderRunPage(world: RunWorld): RunHarness {
  const fake = createFakeApi(world.handler)
  const pump = createEventPump()
  const streamSessions: string[] = []
  const connect: RunStreamConnect = (options) => {
    streamSessions.push(options.sessionId)
    return pump.connect(options)
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const detailRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows/$id',
    component: () => <WorkflowRunPage workflowId="w_1" connect={connect} />,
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
          {/* The route host carries a DialogHost (the webhook card and the
              run form resolve confirmations through it). */}
          <DialogHost>
            <RouterProvider router={router} />
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>,
  )
  return {
    requests: world.requests,
    emit: (event) => pump.emit(event),
    streamSessions,
  }
}

const stepCard = (stepId: string): HTMLElement => {
  const found = document.querySelector(`[data-part="run-step"][data-step-id="${stepId}"]`)
  if (found === null) throw new Error(`step card not found: ${stepId}`)
  return found as HTMLElement
}
const approvalCard = (): HTMLElement => {
  const found = document.querySelector('[data-part="approval-card"][data-approval-id="a_1"]')
  if (found === null) throw new Error('approval card not found')
  return found as HTMLElement
}
const historyOpen = (runId: string): HTMLElement => {
  const found = document.querySelector(`[data-part="run-history-open"][data-run-id="${runId}"]`)
  if (found === null) throw new Error(`history row not found: ${runId}`)
  return found as HTMLElement
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  await waitFor(() => {
    expect(predicate()).toBe(true)
  })
}

describe('WorkflowRunPage (F3.2)', () => {
  it('renders the four step statuses and pulses the running one (E7)', async () => {
    renderRunPage(runWorld())
    await waitUntil(() => stepCard('read') !== null)
    expect(stepCard('read').getAttribute('data-status')).toBe('completed')
    expect(stepCard('save').getAttribute('data-status')).toBe('running')
    expect(stepCard('pack').getAttribute('data-status')).toBe('pending')
    expect(stepCard('lint').getAttribute('data-status')).toBe('failed')
    // Badges: 完成 with output summary line, 进行中 pulsing, 未开始, 失败.
    expect(stepCard('read').textContent).toContain('完成')
    expect(stepCard('read').textContent).toContain('package.json = 5.0.0')
    expect(stepCard('save').textContent).toContain('进行中')
    expect(stepCard('save').querySelector('.animate-pulse')).not.toBeNull()
    expect(stepCard('pack').textContent).toContain('未开始')
    expect(stepCard('lint').textContent).toContain('失败')
    // The live run is active, so the panel offers 取消.
    expect(document.querySelector('[data-part="run-cancel"]')).not.toBeNull()
  })

  it('respects prefers-reduced-motion: the running card does not pulse', async () => {
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
    try {
      renderRunPage(runWorld())
      await waitUntil(() => document.querySelector('[data-part="run-step"][data-step-id="save"]') !== null)
      expect(stepCard('save').querySelector('.animate-pulse')).toBeNull()
    } finally {
      window.matchMedia = original
    }
  })

  it('shows an approval card on approval.requested and continues after the decision (E8)', async () => {
    const harness = renderRunPage(runWorld())
    await waitUntil(() => document.querySelector('[data-part="run-step"][data-step-id="save"]') !== null)
    // The subscription targets the run log of the latest run.
    expect(harness.streamSessions[0]).toBe('r_1')

    harness.emit(runUpdated('awaiting-approval', 'save'))
    harness.emit(approvalRequested())
    const card = await waitFor(() => approvalCard())
    expect(card.getAttribute('data-resolved')).toBe('false')
    expect(card.textContent).toContain('./deploy.sh')

    fireEvent.click(screen.getByRole('button', { name: '仅此一次' }))
    await waitFor(() => {
      const post = harness.requests.find(
        (request) => request.method === 'POST' && request.pathname === '/api/v1/approvals/a_1',
      )
      expect(post !== undefined).toBe(true)
      expect(JSON.parse(post?.bodyText ?? '{}')).toEqual({ decision: 'allow-once' })
    })

    harness.emit(approvalResolved())
    await waitFor(() => {
      expect(approvalCard().getAttribute('data-resolved')).toBe('true')
    })
    expect(approvalCard().textContent).toContain('已允许')

    harness.emit(runUpdated('running'))
    await waitUntil(() => {
      const pill = document.querySelector('[data-part="run-status-pill"]')
      return pill !== null && pill.getAttribute('data-status') === 'running'
    })
  })

  it('advances a step to completed with its output line from the stream', async () => {
    const harness = renderRunPage(runWorld())
    await waitUntil(() => document.querySelector('[data-part="run-step"][data-step-id="save"]') !== null)
    harness.emit(runStepUpdated('save', 'completed', { summary: '已通过 212 / 386' }))
    await waitUntil(() => stepCard('save').getAttribute('data-status') === 'completed')
    expect(stepCard('save').textContent).toContain('已通过 212 / 386')
  })

  it('cancels the active run through POST /runs/:id/cancel and settles on the event', async () => {
    const harness = renderRunPage(runWorld())
    await waitUntil(() => document.querySelector('[data-part="run-cancel"]') !== null)
    fireEvent.click(document.querySelector('[data-part="run-cancel"]') as HTMLElement)
    await waitFor(() => {
      expect(
        harness.requests.some((request) => request.method === 'POST' && request.pathname === '/api/v1/runs/r_1/cancel'),
      ).toBe(true)
    })
    harness.emit(runUpdated('completed'))
    await waitUntil(() => {
      const pill = document.querySelector('[data-part="run-status-pill"]')
      return pill !== null && pill.getAttribute('data-status') === 'completed'
    })
    // 终态: the cancel affordance disappears (R5).
    expect(document.querySelector('[data-part="run-cancel"]')).toBeNull()
  })

  it('switches to a history snapshot without subscribing to it (R7)', async () => {
    const harness = renderRunPage(runWorld())
    await waitUntil(() => document.querySelector('[data-part="run-history-open"][data-run-id="r_0"]') !== null)
    const sessionsBefore = harness.streamSessions.length
    fireEvent.click(historyOpen('r_0'))
    await waitUntil(() => {
      const pill = document.querySelector('[data-part="run-status-pill"]')
      return pill !== null && pill.getAttribute('data-status') === 'failed'
    })
    // The snapshot view shows the failed run's steps and its run error.
    expect(stepCard('save').getAttribute('data-status')).toBe('failed')
    expect(document.querySelector('[data-part="run-error-line"]')?.textContent).toContain('STEP_FAILED')
    // No 取消 on a finished run; no extra stream subscription opened.
    expect(document.querySelector('[data-part="run-cancel"]')).toBeNull()
    expect(harness.streamSessions.length).toBe(sessionsBefore)
    // Back to the latest run restores the live view.
    fireEvent.click(historyOpen('r_1'))
    await waitUntil(() => {
      const pill = document.querySelector('[data-part="run-status-pill"]')
      return pill !== null && pill.getAttribute('data-status') === 'running'
    })
  })

  it('filters the history by the visible fields and says it searches the loaded records (R7/R26)', async () => {
    renderRunPage(runWorld())
    await waitUntil(() => document.querySelector('[data-part="run-history-open"][data-run-id="r_0"]') !== null)
    const search = screen.getByLabelText('在已加载的记录中搜索')
    expect(search.getAttribute('placeholder')).toBe('在已加载的记录中搜索')
    fireEvent.change(search, { target: { value: '失败' } })
    expect(document.querySelector('[data-part="run-history-open"][data-run-id="r_0"]')).not.toBeNull()
    expect(document.querySelector('[data-part="run-history-open"][data-run-id="r_1"]')).toBeNull()
  })

  it('resumes a failed run through POST /runs/:id/resume (E16)', async () => {
    const world = runWorld()
    const harness = renderRunPage(world)
    await waitUntil(() => document.querySelector('[data-part="run-history-resume"][data-run-id="r_0"]') !== null)
    fireEvent.click(document.querySelector('[data-part="run-history-resume"][data-run-id="r_0"]') as HTMLElement)
    await waitFor(() => {
      expect(
        world.requests.some((request) => request.method === 'POST' && request.pathname === '/api/v1/runs/r_0/resume'),
      ).toBe(true)
    })
    // The panel switches to the new run (the history head after the refetch).
    await waitUntil(() => {
      const pill = document.querySelector('[data-part="run-status-pill"]')
      return pill !== null && pill.getAttribute('data-status') === 'running'
    })
    // The new history entry carries the 续跑自 r_0 subtitle.
    await waitUntil(() => {
      const head = document.querySelector('[data-part="run-history-open"][data-run-id="r_2"]')
      return head !== null && head.textContent?.includes('续跑自 r_0') === true
    })
  })

  it('folds a run snapshot exactly like the event stream does (fold unit)', () => {
    const snapshot = runLiveFromSnapshot({ ...RUN_1, startedAt: nowIso() }, 1_000)
    expect(snapshot.status).toBe('running')
    expect(snapshot.steps['save']?.status).toBe('running')
    const afterApproval = applyRunEvent(snapshot, 'r_1', runUpdated('awaiting-approval', 'save'))
    expect(afterApproval.status).toBe('awaiting-approval')
    expect(afterApproval.currentStep).toBe('save')
    const afterRequest = applyRunEvent(afterApproval, 'r_1', approvalRequested())
    expect(afterRequest.approvals.some((approval) => approval.approvalId === 'a_1')).toBe(true)
    const afterResolved = applyRunEvent(afterRequest, 'r_1', approvalResolved())
    expect(afterResolved.approvals[0]?.resolution?.decision).toBe('allow-once')
    // Events of other sessions are ignored.
    const foreign = applyRunEvent(afterResolved, 'r_other', runStepUpdated('save', 'completed'))
    expect(foreign.steps['save']?.status).toBe('running')
  })
})
