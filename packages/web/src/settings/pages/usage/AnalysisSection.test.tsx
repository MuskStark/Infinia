/*
 * The analysis section's aggregate tables with their 花费 columns
 * (specs/web R169 ⑥, example E293's first block): the per-model row shows
 * its `cost` when the model is priced and an empty cell otherwise, the
 * per-day row shows its per-currency rows joined, and each session's cost
 * rides the 本地智能体观测 card beside the session's title.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { UsageBreakdown, UsageDay, UsageModelUsage } from '@infinia/v2-protocol'

import { ApiProvider } from '../../../chat/session/api.js'
import { createFakeApi, jsonResponse } from '../../../test/chatHarness.js'
import { initI18n } from '../../../i18n/index.js'
import { AnalysisSection, LocalAgentCard } from './AnalysisSection.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

// E293's window: two priced days and one priced model (m-a), one
// subscription model (m-s) without a cost.
const DAYS: UsageDay[] = [
  {
    date: '2026-12-25',
    inputTokens: 1_500_000,
    outputTokens: 250_000,
    turns: 3,
    requests: 4,
    costs: [{ amount: 5, currency: 'CNY' }],
  },
  {
    date: '2026-12-26',
    inputTokens: 301_000,
    outputTokens: 100_200,
    turns: 2,
    requests: 3,
    costs: [{ amount: 0.6, currency: 'CNY' }, { amount: 1.2, currency: 'USD' }],
  },
]

const MODELS: UsageModelUsage[] = [
  { modelId: 'm-a', inputTokens: 1_800_000, outputTokens: 250_000, requests: 5, cost: { amount: 5.6, currency: 'CNY' } },
  { modelId: 'm-s', inputTokens: 900_000, outputTokens: 100_000, requests: 3 },
]

const BREAKDOWN: UsageBreakdown = {
  modelDays: DAYS.map((day) => ({
    date: day.date,
    models: [{ modelId: 'm-a', inputTokens: day.inputTokens, outputTokens: day.outputTokens, requests: day.requests }],
  })),
  sessions: [
    {
      sessionId: 's_1',
      inputTokens: 500_000,
      outputTokens: 40_000,
      turns: 3,
      requests: 4,
      costs: [{ amount: 2, currency: 'CNY' }, { amount: 0.5, currency: 'USD' }],
    },
    { sessionId: 's_2', inputTokens: 100_000, outputTokens: 0, turns: 1, requests: 1 },
  ],
}

function renderSection(): void {
  const { api } = createFakeApi((request) => {
    const path = request.url.pathname
    if (path === '/api/v1/usage/breakdown') return jsonResponse(200, BREAKDOWN)
    if (path === '/api/v1/providers' || path === '/api/v1/models') return jsonResponse(200, { items: [], nextCursor: null })
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiProvider api={api}>
        <AnalysisSection windowDays={DAYS} byModel={MODELS} />
      </ApiProvider>
    </QueryClientProvider>,
  )
}

describe('AnalysisSection aggregate tables with 花费 columns (R169 ⑥, E293)', () => {
  it('shows the per-model row cost when priced and an empty cell otherwise', () => {
    renderSection()
    // The by-model rows come from the summary props, so they are immediate.
    const rowA = document.querySelector('[data-part="usage-row"][data-model="m-a"]')
    expect(rowA?.textContent).toContain('¥5.6')
    const rowS = document.querySelector('[data-part="usage-row"][data-model="m-s"]')
    expect(rowS).not.toBeNull()
    expect(rowS?.textContent).not.toContain('¥')
    expect(rowS?.textContent).not.toContain('$')
  })

  it('joins the per-day cost rows side by side', () => {
    renderSection()
    expect(document.querySelector('[data-part="usage-row"][data-day="2026-12-25"]')?.textContent).toContain('¥5')
    expect(document.querySelector('[data-part="usage-row"][data-day="2026-12-26"]')?.textContent).toContain('¥0.6 · $1.2')
  })

  it('shows each session cost in the 本地智能体观测 card, next to its title', async () => {
    render(<LocalAgentCard sessions={BREAKDOWN.sessions} titleOf={(id) => (id === 's_1' ? '调研报告' : undefined)} />)
    const rows = document.querySelectorAll('[data-part="usage-insight-cell"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('调研报告')
    expect(rows[0]?.textContent).toContain('¥2 · $0.5')
    // No price → no currency sign at all (never a 0 placeholder).
    expect(rows[1]?.textContent).toContain('未命名会话')
    expect(rows[1]?.textContent).not.toContain('¥')
    expect(rows[1]?.textContent).not.toContain('$')
  })
})
