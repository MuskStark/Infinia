/*
 * Card F2.6 acceptance, revised for card U9 / specs/web R97 (Cherry tool
 * cards) and card U-D (plain status text in the GenericTools tones): the
 * seven states each render once (derived from real activity +
 * approval shapes produced by the client reducer) with their status text
 * tones, every call renders as its own compact bordered card (no ledger
 * header, no concise/detailed toggle), clicking a card fires onLoadDetail
 * and shows a loading state, the arriving detail renders, and the R11/R23
 * semantics keep their parts.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { ActivityCard } from './ActivityCard.js'
import {
  approvalRequested,
  approvalResolved,
  callAt,
  fold,
  toolCompleted,
  toolCreated,
  toolFailed,
  toolRunning,
} from './fixtures.js'
import { stepState } from './steps.js'
import type { ActivityCall, ToolDetailData } from './types.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

function detailLoader(detail: ToolDetailData): (callId: string) => Promise<ToolDetailData> {
  return vi.fn((callId: string) => Promise.resolve(detail))
}

function cardOf(container: HTMLElement, callId: string): HTMLElement {
  const card = container.querySelector<HTMLElement>(
    `[data-part="tool-card"][data-call-id="${callId}"]`,
  )
  if (card === null) throw new Error(`tool card ${callId} not rendered`)
  return card
}

function rowOf(container: HTMLElement, callId: string): HTMLElement {
  const row = cardOf(container, callId).querySelector<HTMLElement>('[data-part="tool-card-row"]')
  if (row === null) throw new Error(`row of ${callId} not rendered`)
  return row
}

function pillOf(container: HTMLElement, callId: string): Element {
  const pill = cardOf(container, callId).querySelector('[data-part="tool-status"]')
  if (pill === null) throw new Error(`status pill for ${callId} not rendered`)
  return pill
}

function renderCard(
  calls: readonly ActivityCall[],
  options?: { readonly onLoadDetail?: (callId: string) => Promise<ToolDetailData> },
): RenderResult {
  return render(
    <ActivityCard calls={calls} onLoadDetail={options?.onLoadDetail ?? detailLoader(FAKE_DETAIL)} />,
  )
}

const FAKE_DETAIL: ToolDetailData = {
  kind: 'command-output',
  command: 'pnpm test -- auth',
  exitCode: 0,
  output: 'all green',
}

// — the seven states, each folded from real events —

function succeededCall(): ActivityCall {
  const view = fold(
    toolCreated({ callId: 'c_ok', tool: 'read-file', effect: 'read', target: 'src/a.ts' }),
    toolCompleted({
      callId: 'c_ok',
      tool: 'read-file',
      effect: 'read',
      target: 'src/a.ts',
      durationMs: 100,
      summary: 'read ok',
    }),
  )
  return callAt(view, 'c_ok')
}

// The second-walkthrough regression: a finished run-command used to keep its
// execute effect colour (danger) and read as a failure.
function succeededExecuteCall(): ActivityCall {
  const view = fold(
    toolCreated({ callId: 'c_exec', tool: 'run-command', effect: 'execute', target: 'pnpm build' }),
    toolCompleted({
      callId: 'c_exec',
      tool: 'run-command',
      effect: 'execute',
      target: 'pnpm build',
      durationMs: 400,
      summary: 'built',
    }),
  )
  return callAt(view, 'c_exec')
}

function runningCall(): ActivityCall {
  const view = fold(
    toolCreated({ callId: 'c_run', tool: 'run-command', effect: 'execute', target: 'pnpm build' }),
    toolRunning({ callId: 'c_run', tool: 'run-command', effect: 'execute', target: 'pnpm build' }),
  )
  return callAt(view, 'c_run')
}

function awaitingCall(): ActivityCall {
  const view = fold(
    toolCreated({ callId: 'c_wait', tool: 'run-command', effect: 'execute', target: 'pnpm test -- auth' }),
    approvalRequested({ approvalId: 'ap_1', callId: 'c_wait', title: 'Run command', reason: 'execute needs approval', command: 'pnpm test -- auth' }),
  )
  return callAt(view, 'c_wait')
}

function failedCall(): ActivityCall {
  const view = fold(
    toolCreated({ callId: 'c_fail', tool: 'run-command', effect: 'execute', target: 'pnpm test' }),
    toolFailed({
      callId: 'c_fail',
      tool: 'run-command',
      effect: 'execute',
      target: 'pnpm test',
      durationMs: 300,
      code: 'TOOL_FAILED',
      message: 'tests broke',
    }),
  )
  return callAt(view, 'c_fail')
}

function deniedCall(): ActivityCall {
  const view = fold(
    toolCreated({ callId: 'c_deny', tool: 'run-command', effect: 'execute', target: 'rm -rf /' }),
    approvalRequested({ approvalId: 'ap_2', callId: 'c_deny', title: 'Run command', reason: 'execute needs approval' }),
    approvalResolved({ approvalId: 'ap_2', decision: 'deny', by: 'user' }),
  )
  return callAt(view, 'c_deny')
}

function cancelledCall(): ActivityCall {
  const view = fold(
    toolCreated({ callId: 'c_cancel', tool: 'run-command', effect: 'execute', target: 'pnpm test' }),
    approvalRequested({ approvalId: 'ap_3', callId: 'c_cancel', title: 'Run command', reason: 'execute needs approval' }),
    approvalResolved({ approvalId: 'ap_3', decision: 'deny', by: 'cancel' }),
  )
  return callAt(view, 'c_cancel')
}

function timeoutCall(): ActivityCall {
  const view = fold(
    toolCreated({ callId: 'c_time', tool: 'run-command', effect: 'execute', target: 'pnpm test' }),
    approvalRequested({ approvalId: 'ap_4', callId: 'c_time', title: 'Run command', reason: 'execute needs approval' }),
    approvalResolved({ approvalId: 'ap_4', decision: 'deny', by: 'timeout' }),
  )
  return callAt(view, 'c_time')
}

describe('stepState derives the seven states from real folds', () => {
  it('succeeded', () => {
    expect(stepState(succeededCall())).toBe('succeeded')
  })
  it('running', () => {
    expect(stepState(runningCall())).toBe('running')
  })
  it('awaiting-approval', () => {
    expect(stepState(awaitingCall())).toBe('awaiting-approval')
  })
  it('failed', () => {
    expect(stepState(failedCall())).toBe('failed')
  })
  it('denied', () => {
    expect(stepState(deniedCall())).toBe('denied')
  })
  it('cancelled', () => {
    expect(stepState(cancelledCall())).toBe('cancelled')
  })
  it('timeout', () => {
    expect(stepState(timeoutCall())).toBe('timeout')
  })
})

describe('ActivityCard tool cards (specs/web R97)', () => {
  it('renders one compact bordered card per call with icon, verb, target and duration', () => {
    const { container } = renderCard([succeededCall()])
    const card = cardOf(container, 'c_ok')
    expect(card.querySelector('[data-part="tool-icon"]')).not.toBeNull()
    expect(card.querySelector('[data-part="tool-verb"]')?.textContent).toBe('读取')
    expect(card.querySelector('[data-part="tool-target"]')?.textContent).toBe('src/a.ts')
    expect(card.textContent).toContain('0.1 秒')
    const pill = pillOf(container, 'c_ok')
    expect(pill.getAttribute('data-state')).toBe('succeeded')
    expect(pill.className).toContain('--success')
    expect(pill.className).not.toContain('--danger')
    expect(pill.textContent).toBe('成功')
  })

  it('never colours a succeeded execute card with the danger pill', () => {
    const { container } = renderCard([succeededExecuteCall()])
    const pill = pillOf(container, 'c_exec')
    expect(pill.getAttribute('data-state')).toBe('succeeded')
    expect(pill.className).toContain('--success')
    expect(pill.className).not.toContain('--danger')
  })

  it('colors a running card with the accent status text and the 进行中 label', () => {
    const { container } = renderCard([runningCall()])
    const pill = pillOf(container, 'c_run')
    expect(pill.getAttribute('data-state')).toBe('running')
    expect(pill.className).toContain('--accent')
    expect(pill.className).not.toContain('--warning')
    expect(pill.textContent).toBe('进行中')
  })

  // Card V-D (R154 / E277; Cherry GenericTools maps awaiting to --warning,
  // providers.css:19): the tokens now carry --warning, so the awaiting state
  // reads the warning tone — the former accent fallback (card U-D) is gone.
  it('renders an awaiting card with the warning tone and the 等待批准 label', () => {
    const { container } = renderCard([awaitingCall()])
    const pill = pillOf(container, 'c_wait')
    expect(pill.getAttribute('data-state')).toBe('awaiting-approval')
    expect(pill.className).toContain('text-[color:var(--warning)]')
    expect(pill.className).not.toContain('--accent')
    expect(rowOf(container, 'c_wait').textContent).toContain('等待批准')
    expect(rowOf(container, 'c_wait').getAttribute('aria-expanded')).toBe('false')
  })

  // Card U-D (Cherry GenericTools' StatusIndicator): failures read as plain
  // muted text with the small triangle — the danger pill is gone. Card V-D
  // (R154; Cherry GenericTools.tsx renders TriangleAlert size={13}): the
  // triangle grows to 13px.
  it('renders a failed card with the muted status text, its 13px triangle and duration', () => {
    const { container } = renderCard([failedCall()])
    const pill = pillOf(container, 'c_fail')
    expect(pill.getAttribute('data-state')).toBe('failed')
    expect(pill.className).toContain('--text-3')
    expect(pill.className).not.toContain('--danger')
    const triangle = pill.querySelector('svg')
    expect(triangle).not.toBeNull()
    expect(triangle?.getAttribute('class')).toContain('h-[13px]')
    expect(triangle?.getAttribute('class')).toContain('w-[13px]')
    expect(cardOf(container, 'c_fail').textContent).toContain('0.3 秒')
    expect(cardOf(container, 'c_fail').textContent).toContain('运行')
  })

  it('renders a denied card with the neutral status text', () => {
    const { container } = renderCard([deniedCall()])
    const pill = pillOf(container, 'c_deny')
    expect(pill.getAttribute('data-state')).toBe('denied')
    expect(pill.className).toContain('--text-2')
    expect(pill.className).not.toContain('--danger')
    expect(pill.textContent).toBe('已拒绝')
  })

  // Card U-D (Cherry GenericTools): the indicator is plain coloured text —
  // no pill background, padding or rounding.
  it('renders the status indicator without pill chrome (card U-D)', () => {
    const { container } = renderCard([succeededCall(), runningCall()])
    for (const callId of ['c_ok', 'c_run']) {
      const pill = pillOf(container, callId)
      expect(pill.className).not.toContain('rounded-full')
      expect(pill.className).not.toContain('px-2')
      expect(pill.className).not.toContain('py-0.5')
      expect(pill.className).not.toContain('--soft')
      expect(pill.className).not.toContain('bg-[')
      expect(pill.className).toContain('text-[length:var(--fs-12)]')
    }
  })

  it('renders a cancelled card', () => {
    const { container } = renderCard([cancelledCall()])
    expect(pillOf(container, 'c_cancel').getAttribute('data-state')).toBe('cancelled')
    expect(cardOf(container, 'c_cancel').textContent).toContain('已取消')
  })

  it('renders a timeout card', () => {
    const { container } = renderCard([timeoutCall()])
    expect(pillOf(container, 'c_time').getAttribute('data-state')).toBe('timeout')
    expect(cardOf(container, 'c_time').textContent).toContain('已超时')
  })

  it('renders one card per call with no ledger header and no mode toggle', () => {
    const { container } = renderCard([succeededCall(), runningCall(), awaitingCall()])
    expect(container.querySelectorAll('[data-part="tool-card"]')).toHaveLength(3)
    expect(screen.queryByText('3 步操作')).toBeNull()
    expect(container.querySelector('[data-part="mode-toggle"]')).toBeNull()
    expect(container.querySelector('[data-part="activity-head"]')).toBeNull()
  })

  it('shows +N -M counts when the result carries them', () => {
    const view = fold(
      toolCreated({ callId: 'c_edit', tool: 'edit-file', effect: 'write', target: 'auth.css' }),
      toolCompleted({
        callId: 'c_edit',
        tool: 'edit-file',
        effect: 'write',
        target: 'auth.css',
        durationMs: 120,
        summary: 'edited',
        output: { addedLines: 2, removedLines: 1 },
      }),
    )
    const { container } = renderCard([callAt(view, 'c_edit')])
    const counts = container.querySelector('[data-part="tool-diff"]')
    expect(counts?.textContent).toBe('+2 -1')
  })

  // specs/web/SPEC.md R23 (card W3): a run-command call whose output carries
  // a background `taskId` annotates the existing card with the background
  // summary — no extra timeline row, nothing else about the card changes.
  it('annotates a background-start card with 后台运行中 · task (E31)', () => {
    const view = fold(
      toolCreated({ callId: 'c_bg', tool: 'run-command', effect: 'execute', target: 'pnpm build' }),
      toolCompleted({
        callId: 'c_bg',
        tool: 'run-command',
        effect: 'execute',
        target: 'pnpm build',
        durationMs: 5,
        summary: 'started task task_1',
        output: { taskId: 'task_1', status: 'running', outputPath: '/data/tasks/s_x/task_1.log' },
      }),
    )
    const { container } = renderCard([callAt(view, 'c_bg')])
    const summary = container.querySelector('[data-part="tool-background"]')
    expect(summary?.textContent).toBe('后台运行中 · task_1')
    // The rest of the card is unchanged: verb, target, status pill all as usual.
    expect(cardOf(container, 'c_bg').textContent).toContain('pnpm build')
    expect(pillOf(container, 'c_bg').getAttribute('data-state')).toBe('succeeded')
  })

  // specs/web R169 ⑧〔2026-12-26 补〕E293: a completed `task` call annotates
  // its row with the child's model and cost; a null cost shows the model
  // alone, a failed call shows neither.
  it('annotates a completed task call with the child model and its cost (E293)', () => {
    const view = fold(
      toolCreated({ callId: 'c_task', tool: 'task', effect: 'read', target: '调研' }),
      toolCompleted({
        callId: 'c_task',
        tool: 'task',
        effect: 'read',
        target: '调研',
        durationMs: 5,
        summary: 'delegated',
        output: { text: 'done\nchild session: s_c', sessionId: 's_c', model: 'm-b', cost: { amount: 5, currency: 'CNY' } },
      }),
    )
    const { container } = renderCard([callAt(view, 'c_task')])
    expect(container.querySelector('[data-part="tool-cost"]')?.textContent).toBe('m-b · ¥5')
    // The row is still the ordinary expandable tool card.
    expect(cardOf(container, 'c_task').textContent).toContain('调研')
    expect(pillOf(container, 'c_task').getAttribute('data-state')).toBe('succeeded')
  })

  it('shows the model alone for a null cost and nothing for a failed task call (E293)', () => {
    const priced = fold(
      toolCreated({ callId: 'c_free', tool: 'task', effect: 'read', target: 'a' }),
      toolCompleted({
        callId: 'c_free',
        tool: 'task',
        effect: 'read',
        target: 'a',
        durationMs: 5,
        summary: 'delegated',
        output: { text: 'done', sessionId: 's_c', model: 'm-b', cost: null },
      }),
      toolCreated({ callId: 'c_fail', tool: 'task', effect: 'read', target: 'b' }),
      toolFailed({ callId: 'c_fail', tool: 'task', effect: 'read', target: 'b', durationMs: 1, code: 'SUBAGENT_FAILED', message: 'failed' }),
    )
    const { container } = renderCard([callAt(priced, 'c_free'), callAt(priced, 'c_fail')])
    expect(cardOf(container, 'c_free').querySelector('[data-part="tool-cost"]')?.textContent).toBe('m-b')
    expect(cardOf(container, 'c_fail').querySelector('[data-part="tool-cost"]')).toBeNull()
  })

  it('leaves cards whose output has no taskId untouched (E31)', () => {
    const { container } = renderCard([succeededCall()])
    expect(container.querySelector('[data-part="tool-background"]')).toBeNull()
  })
})

describe('ActivityCard detail expansion', () => {
  it('clicking a card fires onLoadDetail and shows the loading state', async () => {
    let resolveDetail!: (detail: ToolDetailData) => void
    const loader = vi.fn(
      () =>
        new Promise<ToolDetailData>((resolve) => {
          resolveDetail = resolve
        }),
    )
    const { container } = renderCard([succeededCall()], { onLoadDetail: loader })
    fireEvent.click(rowOf(container, 'c_ok'))
    expect(loader).toHaveBeenCalledWith('c_ok')
    expect(rowOf(container, 'c_ok').getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('[data-part="step-loading"]')).not.toBeNull()

    await act(async () => {
      resolveDetail(FAKE_DETAIL)
    })
    expect(container.querySelector('[data-part="step-loading"]')).toBeNull()
    expect(container.querySelector('[data-part="tool-detail"]')).not.toBeNull()
    expect(screen.getByText('pnpm test -- auth')).toBeTruthy()
  })

  it('collapses on the second click and reuses the cached detail without reloading', async () => {
    const loader = vi.fn(() => Promise.resolve(FAKE_DETAIL))
    const { container } = renderCard([succeededCall()], { onLoadDetail: loader })
    const row = rowOf(container, 'c_ok')

    fireEvent.click(row)
    await act(async () => {})
    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-part="step-detail"]')).toBeNull()

    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('[data-part="step-loading"]')).toBeNull()
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('shows the error state when the detail load rejects', async () => {
    const loader = vi.fn(() => Promise.reject(new Error('boom')))
    const { container } = renderCard([succeededCall()], { onLoadDetail: loader })
    fireEvent.click(rowOf(container, 'c_ok'))
    await act(async () => {
      await Promise.resolve()
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(container.querySelector('[data-part="step-error"]')).not.toBeNull()
  })

  // specs/web/SPEC.md R11 (card W2): a denied call — in plan mode the server
  // answers write/execute tools with a tool error — renders its message
  // verbatim in the expanded card, so the denial is never hidden.
  it('renders a denied call’s server message verbatim in the expanded card (specs/web R11)', async () => {
    const view = fold(
      toolCreated({ callId: 'c_plan', tool: 'write-file', effect: 'write', target: 'src/plan.ts' }),
      toolFailed({
        callId: 'c_plan',
        tool: 'write-file',
        effect: 'write',
        target: 'src/plan.ts',
        durationMs: 0,
        code: 'PLAN_MODE_TOOL_DENIED',
        message: 'plan mode: only read-only tools are allowed; present the plan with exit-plan-mode',
      }),
    )
    const { container } = renderCard([callAt(view, 'c_plan')], {
      onLoadDetail: vi.fn(() => Promise.resolve<ToolDetailData>({ kind: 'none' })),
    })
    fireEvent.click(rowOf(container, 'c_plan'))
    await act(async () => {})
    const failure = container.querySelector('[data-part="step-failure"]')
    expect(failure).not.toBeNull()
    expect(failure?.textContent).toBe(
      'plan mode: only read-only tools are allowed; present the plan with exit-plan-mode',
    )
  })
})
