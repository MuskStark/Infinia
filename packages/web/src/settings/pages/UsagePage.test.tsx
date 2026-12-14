/*
 * 用量 page (card U7, specs/web/SPEC.md R93; supersedes the F4.9 bar-chart
 * tests): the Cherry overview — metric cells over the backend
 * GET /api/v1/usage summary, the wired window selector filtering the per-day
 * rows, the heatmap + insight cells + aggregate tables when usage exists,
 * the unified empty state otherwise, and — 〔2026-12-13 修订 · R93〕— the
 * WIRED analysis controls and 本地智能体观测 card over
 * `GET /api/v1/usage/breakdown` (they used to render disabled). The old
 * bar-chart and dimension-switch tests were replaced by the rewrite.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument, type UsageSummary } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse } from '../../test/chatHarness.js'
import { makeSession } from '../../test/chatWorld.js'
import { createFakePlatform } from '../../test/fakePlatform.js'
import { isUsageEmpty } from '../usageStore.js'
import { initI18n } from '../../i18n/index.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { UsagePage } from './UsagePage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

const DOC: SettingsDocument = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  memory: DEFAULT_MEMORY_SETTINGS,
  // specs/projects R9 (card P1): the new settings group.
  projects: { lastProjectId: null },
  budget: DEFAULT_BUDGET_SETTINGS,
  context: DEFAULT_CONTEXT_SETTINGS,
  client: {},
  system: { dataDir: '/data', version: '1.2.0' },
}

// 2026-09-01 sits outside the 30-day window but inside 最近一年 (relative to
// the real clock), so the window selector provably filters rows.
const SUMMARY: UsageSummary = {
  days: [
    { date: '2026-09-01', inputTokens: 610_000, outputTokens: 180_000, turns: 4, requests: 9 },
    { date: '2026-12-01', inputTokens: 120_000, outputTokens: 40_000, turns: 3, requests: 7 },
  ],
  models: [
    { modelId: 'm-pro', inputTokens: 610_000, outputTokens: 180_000, requests: 6 },
    { modelId: 'm-flash', inputTokens: 120_000, outputTokens: 40_000, requests: 10 },
  ],
  // 〔2026-12-13 补〕run-attributed spend (S-10 R22) — the runs insight cell.
  runs: { inputTokens: 30_000, outputTokens: 10_000, requests: 4 },
}

const BREAKDOWN = {
  modelDays: [
    { date: '2026-12-01', models: [{ modelId: 'm-pro', inputTokens: 120_000, outputTokens: 40_000, requests: 6 }] },
    { date: '2026-09-01', models: [{ modelId: 'm-flash', inputTokens: 610_000, outputTokens: 180_000, requests: 10 }] },
  ],
  sessions: [
    { sessionId: 's_titled', inputTokens: 500_000, outputTokens: 40_000, turns: 7, requests: 9 },
    { sessionId: 's_untitled', inputTokens: 100_000, outputTokens: 0, turns: 2, requests: 3 },
  ],
}

const EMPTY_SUMMARY: UsageSummary = { days: [], models: [], runs: { inputTokens: 0, outputTokens: 0, requests: 0 } }

function renderPage(summary: UsageSummary = SUMMARY): { requests: { method: string; path: string }[] } {
  const requests: { method: string; path: string }[] = []
  const { api } = createFakeApi((request) => {
    requests.push({ method: request.method, path: request.url.pathname })
    if (request.method === 'GET' && request.url.pathname === '/api/v1/usage') {
      return jsonResponse(200, summary)
    }
    if (request.method === 'GET' && request.url.pathname === '/api/v1/usage/breakdown') {
      return jsonResponse(200, isUsageEmpty(summary) ? { modelDays: [], sessions: [] } : BREAKDOWN)
    }
    if (request.method === 'GET' && request.url.pathname === '/api/v1/sessions') {
      return jsonResponse(200, {
        items: [makeSession({ id: 's_titled', title: '周报草稿' }), makeSession({ id: 's_untitled', title: '' })],
        nextCursor: null,
      })
    }
    return jsonResponse(200, DOC)
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>
              <UsagePage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests }
}

describe('UsagePage (card U7, R93)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', () => {
    renderPage()
    expect(document.querySelector('[data-part="usage-overview"]')).not.toBeNull()
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the overview metric strip from the usage API (requests are the model-request counter, R41 2026-12-13 补)', async () => {
    renderPage()
    expect(screen.getByText('概览')).toBeTruthy()
    // The summary line reads the default 30-day window (one day inside it).
    await screen.findByTestId('usage-metric-requests')
    expect(screen.getByTestId('usage-summary-line').textContent).toContain('最近 30 天')
    expect((screen.getByTestId('usage-metric-requests') as HTMLElement).textContent).toContain('7')
    expect((screen.getByTestId('usage-metric-tokens') as HTMLElement).textContent).toContain('160K')
    expect((screen.getByTestId('usage-metric-cost') as HTMLElement).textContent).toContain('N/A')
    expect((screen.getByTestId('usage-metric-cache') as HTMLElement).textContent).toContain('发送新请求后开始统计')
  })

  it('shows insight cells, the heatmap and the aggregate tables when usage exists', async () => {
    renderPage()
    await screen.findByTestId('usage-insights')
    expect(screen.getByTestId('usage-heatmap')).toBeTruthy()
    // The runs insight cell (S-10 R22): the workflow runs' tokens + requests.
    expect((screen.getByTestId('usage-insight-runs') as HTMLElement).textContent).toContain('工作流运行')
    expect((screen.getByTestId('usage-insight-runs') as HTMLElement).textContent).toContain('40K')
    // The wired aggregate tables: by-day rows and by-model rows.
    expect(document.querySelector('[data-part="usage-table"][data-dimension="day"]')).toBeTruthy()
    expect(document.querySelector('[data-part="usage-row"][data-day="2026-12-01"]')).toBeTruthy()
    expect(screen.getAllByText('m-pro').length).toBeGreaterThan(0)
    // 〔2026-12-13 修订 · R93〕The analysis controls are wired: the chart
    // draws the breakdown's series and no control is disabled.
    expect(await screen.findByTestId('usage-legend-item')).toBeTruthy()
    expect(document.querySelector('[data-part="usage-chart"][data-chart="bar"]')).toBeTruthy()
    expect((screen.getByTestId('usage-analysis-panel') as HTMLElement).textContent).not.toContain('暂无用量分布')
    for (const name of ['分组', '指标', 'Top']) {
      const trigger = screen.getByRole('combobox', { name }) as HTMLButtonElement
      expect(trigger.hasAttribute('disabled') || trigger.getAttribute('data-disabled') === 'true').toBe(false)
    }
    // The legend lists each kept group with its total, and hides a series on click.
    const legends = screen.getAllByTestId('usage-legend-item')
    // The 30-day window leaves out the 2026-09-01 row (m-flash).
    expect(legends.map((node) => node.textContent)).toEqual(['m-pro160K Token'])
    fireEvent.click(legends[0]!)
    expect(legends[0]!.getAttribute('aria-pressed')).toBe('false')
  })

  it('the chart, granularity and metric controls change what is plotted', async () => {
    renderPage()
    await screen.findByTestId('usage-legend-item')
    // 饼图 replaces the bar chart.
    fireEvent.click(screen.getByTestId('usage-analysis-chart-pie'))
    expect(document.querySelector('[data-part="usage-chart"][data-chart="pie"]')).toBeTruthy()
    expect(document.querySelector('[data-part="usage-chart"][data-chart="bar"]')).toBeNull()
    fireEvent.click(screen.getByTestId('usage-analysis-chart-line'))
    expect(document.querySelector('[data-part="usage-chart"][data-chart="line"]')).toBeTruthy()
    // 请求数 as the metric rewrites the legend totals.
    // 最近一年 widens the window to the September row; 请求数 as the metric rewrites the legend.
    fireEvent.click(screen.getByRole('radio', { name: '最近一年' }))
    await waitFor(() => {
      expect(screen.getAllByTestId('usage-legend-item').map((node) => node.textContent)).toEqual(['m-flash790K Token', 'm-pro160K Token'])
    })
    fireEvent.click(screen.getByRole('combobox', { name: '指标' }))
    fireEvent.click(await screen.findByRole('option', { name: '请求数' }))
    await waitFor(() => {
      expect(screen.getAllByTestId('usage-legend-item').map((node) => node.textContent)).toEqual(['m-flash10 请求数', 'm-pro6 请求数'])
    })
  })

  it('the 本地智能体观测 card lists the per-session turns and spend by its scope', async () => {
    renderPage()
    await screen.findByTestId('usage-insights')
    // 已报告轮次 scope: each session's turn count, titled through the session list.
    const rows = await screen.findByTestId('usage-local-rows')
    expect(rows.getAttribute('data-scope')).toBe('turn')
    expect(rows.textContent).toContain('周报草稿')
    expect(rows.textContent).toContain('未命名会话')
    expect((screen.getByTestId('usage-local-scope') as HTMLElement).getAttribute('aria-disabled')).not.toBe('true')
    // 原生会话费用 scope: each session's own token spend.
    fireEvent.click(screen.getByRole('radio', { name: '原生会话费用' }))
    await waitFor(() => {
      expect(screen.getByTestId('usage-local-rows').getAttribute('data-scope')).toBe('session-cost')
    })
    expect(screen.getByTestId('usage-local-rows').textContent).toContain('540K')
  })

  it('the window selector filters the per-day rows locally', async () => {
    renderPage()
    await screen.findByTestId('usage-metric-tokens')
    expect(document.querySelector('[data-part="usage-row"][data-day="2026-09-01"]')).toBeNull()
    // Switch to 最近一年: both rows appear (the request never re-fires — the
    // filter is local per R93).
    fireEvent.click(screen.getByRole('radio', { name: '最近一年' }))
    await waitFor(() => {
      expect(document.querySelector('[data-part="usage-row"][data-day="2026-09-01"]')).toBeTruthy()
    })
    expect(screen.getByTestId('usage-summary-line').textContent).toContain('最近一年')
  })

  it('shows the unified empty state and an empty — not disabled — local-agent card for a fresh workspace', async () => {
    renderPage(EMPTY_SUMMARY)
    // The empty panel (with the description) is the awaited anchor; the
    // local-agent card's own 暂无用量 line renders immediately.
    expect(await screen.findByTestId('usage-empty')).toBeTruthy()
    expect(screen.getAllByText('暂无用量').length).toBeGreaterThan(1)
    expect(screen.getByText('支持的 AI 请求产生用量记录后，这里会显示数据。')).toBeTruthy()
    // No heatmap, no analysis section without usage.
    expect(document.querySelector('[data-testid="usage-heatmap"]')).toBeNull()
    expect(document.querySelector('[data-testid="usage-analysis"]')).toBeNull()
    // The 本地智能体观测 card keeps its empty line; its scope control stays usable.
    expect(screen.getByText('本地智能体观测')).toBeTruthy()
    expect(screen.getByTestId('usage-local-empty').textContent).toBe('暂无用量')
    expect((screen.getByTestId('usage-local-scope') as HTMLElement).getAttribute('aria-disabled')).not.toBe('true')
  })
})
