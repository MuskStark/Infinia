/*
 * 用量 settings (card U7, specs/web/SPEC.md R93; supersedes the F4.9
 * bar-chart page): Cherry Studio's usage overview 1:1 — the 概览 header
 * with the window selector (wired: the per-day rows are filtered locally),
 * the four metric cells (总成本 — the window's cost per currency, N/A while
 * nothing is priced, specs/web R169 ⑥〔2026-12-26 真机验证修订〕; 请求数 = the protocol's completed-turn
 * counter, 总 Token 数, 缓存命中率 without data), the insight cells, the
 * 每日活动 heatmap, the empty state for a fresh workspace, and — 〔2026-12-13
 * 修订 · R93〕— the wired analysis section and 本地智能体观测 card
 * (`usage/AnalysisSection.tsx`, over `GET /usage/breakdown`), and —
 * 〔2026-12-26 补 · R169 ⑥〕— the 花费 card under the chart card
 * No in-page h1 (card U5 removes them).
 */
import type { ReactNode } from 'react'
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ApiError } from '@infinia/v2-client'
import type { SessionList, UsageBreakdown, UsageDay } from '@infinia/v2-protocol'
import { EmptyState, SegmentedControl, Skeleton } from '@infinia/v2-ui'

import { ContentColumn } from '../../app/ContentColumn.js'
import { useOptionalApi } from '../../chat/session/api.js'
import {
  formatCompactTokens,
  filterUsageDays,
  isUsageEmpty,
  USAGE_WINDOWS,
  usageLongestStreak,
  usageTotals,
  type UsageWindowKey,
} from '../usageStore.js'
import { SESSIONS_QUERY_KEY } from '../../chat/session/queries.js'
import { useUsageQuery } from '../queries.js'
import { AnalysisSection, LocalAgentCard, USAGE_BREAKDOWN_QUERY_KEY } from './usage/AnalysisSection.js'
import { UsageHeatmap, type UsageHeatBucket } from './usage/heatmap.js'
import { BudgetCard } from './usage/BudgetCard.js'
import { formatCosts, windowCosts, windowUnpricedTokens } from './usage/costFormat.js'
import { InsightCell, MetricCell, UsagePanel, UsagePanelTitle } from './usage/primitives.js'

const CELL_GRID_CLASS = 'grid min-w-0 grid-cols-1 gap-px bg-[color:var(--border)] sm:grid-cols-2 lg:grid-cols-4'

export function UsagePage(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const usage = useUsageQuery(api)
  const [windowKey, setWindowKey] = useState<UsageWindowKey>('30d')
  // R93 〔2026-12-13 修订〕: the per-session rows of the breakdown, titled by the session list.
  const breakdown = useQuery<UsageBreakdown, ApiError>({
    queryKey: USAGE_BREAKDOWN_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('UsagePage requires an ApiProvider above the component.')
      return api.system.getUsageBreakdown({}, { signal })
    },
    enabled: api !== null,
  })
  // Optional on purpose: the page renders without an Api (settings shell tests).
  const sessionList = useQuery<SessionList, ApiError>({
    queryKey: SESSIONS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('UsagePage requires an ApiProvider above the component.')
      return api.sessions.listSessions({ archived: true }, { signal })
    },
    enabled: api !== null,
  })

  const summary = usage.data ?? null
  const loading = usage.isLoading && summary === null
  const windowDays = useMemo(
    () => (summary === null ? [] : filterUsageDays(summary.days, windowKey, Date.now())),
    [summary, windowKey],
  )
  const totals = usageTotals(windowDays)
  // R169 ⑥: the window's cost rows (per currency) and its unpriced tokens.
  const costs = windowCosts(windowDays)
  const unpricedTokens = windowUnpricedTokens(windowDays)
  const empty = !loading && (summary === null || isUsageEmpty(summary))
  const hasUsage = !loading && summary !== null && !isUsageEmpty(summary)

  const windowLabel = t(USAGE_WINDOWS.find((candidate) => candidate.key === windowKey)?.labelKey ?? 'app.settings.usage.window.30d')

  const heatBuckets: UsageHeatBucket[] = useMemo(
    () => windowDays.map((row) => ({ date: row.date, tokens: row.inputTokens + row.outputTokens, requests: row.requests })),
    [windowDays],
  )

  const activeDays = windowDays.filter((row) => row.turns > 0)
  const streak = usageLongestStreak(windowDays)
  const peakDay = windowDays.reduce<UsageDay | undefined>(
    (best, row) => (best === undefined || row.inputTokens + row.outputTokens > best.inputTokens + best.outputTokens ? row : best),
    undefined,
  )
  const topModel = summary?.models[0]
  const dailyAverage = activeDays.length > 0 ? Math.round(totals.tokens / activeDays.length) : 0
  const dayFormatter = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  const titleOf = (sessionId: string): string | undefined => sessionList.data?.items.find((session) => session.id === sessionId)?.title || undefined

  const summaryLine = t('app.settings.usage.summary', {
    window: windowLabel,
    tokens: formatCompactTokens(totals.tokens),
    requests: totals.requests,
  })

  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 1024px column; the panels stack 28px apart (the old
    // max-w-5xl/gap-6 wrapper is gone).
    <ContentColumn data-part="settings-column" data-page="settings-usage" width="wide" gap="cards">
      <div data-part="usage-overview" className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 data-part="usage-overview-title" className="text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
            {t('app.settings.usage.overview')}
          </h2>
          <p data-testid="usage-summary-line" className="mt-1 text-[length:var(--fs-14)] text-[color:var(--text-3)]">
            {usage.isError ? t('app.settings.usage.loadFailed') : summaryLine}
          </p>
        </div>
        <SegmentedControl
          size="sm"
          data-testid="usage-window"
          options={USAGE_WINDOWS.map((candidate) => ({ value: candidate.key, label: t(candidate.labelKey) }))}
          value={windowKey}
          onValueChange={(value) => setWindowKey(value as UsageWindowKey)}
        />
      </div>

      <section className="flex min-w-0 flex-col gap-3" aria-label={t('app.settings.usage.overview')}>
        <UsagePanel testId="usage-metrics">
          {loading ? (
            <div className={CELL_GRID_CLASS} data-testid="usage-loading">
              {[0, 1, 2, 3].map((index) => (
                <div key={index} className="bg-[color:var(--bg)] p-3 px-4">
                  <Skeleton className="h-20 rounded-md" />
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className={CELL_GRID_CLASS}>
                {/* R169 ⑥〔2026-12-26 真机验证修订〕: the overview's own 总成本
                    cell IS the cost readout — one figure per currency, side by
                    side, never converted or totalled across currencies; N/A
                    only while nothing in the window is priced. Tokens no price
                    could cover are named in the helper, never folded into 0. */}
                <MetricCell
                  testId="usage-metric-cost"
                  label={t('app.settings.usage.cards.totalCost')}
                  value={costs.length === 0 ? t('app.settings.usage.cards.none') : formatCosts(costs, ' · ')}
                  helper={
                    unpricedTokens > 0
                      ? `${t('app.settings.usage.cost.unpriced', { tokens: unpricedTokens })} · ${t('app.settings.usage.cost.unpricedHint')}`
                      : t('app.settings.usage.cards.costDisclosure')
                  }
                />
                <MetricCell
                  testId="usage-metric-requests"
                  label={t('app.settings.usage.cards.totalRequests')}
                  value={formatCompactTokens(totals.requests)}
                  trendValues={windowDays.map((row) => row.requests)}
                />
                <MetricCell
                  testId="usage-metric-tokens"
                  label={t('app.settings.usage.cards.totalTokens')}
                  value={formatCompactTokens(totals.tokens)}
                  trendValues={windowDays.map((row) => row.inputTokens + row.outputTokens)}
                />
                <MetricCell
                  testId="usage-metric-cache"
                  label={t('app.settings.usage.cards.cacheHitRate')}
                  value={<span className="text-[length:var(--fs-14)] leading-5">{t('app.settings.usage.cards.cacheStartsWithNewRequests')}</span>}
                />
              </div>
              {hasUsage ? (
                <div className={`${CELL_GRID_CLASS} border-t border-[color:var(--border)]`} data-testid="usage-insights">
                  <InsightCell
                    label={t('app.settings.usage.cards.activeDays')}
                    value={activeDays.length}
                    helper={t('app.settings.usage.cards.streak', { days: streak })}
                  />
                  <InsightCell
                    label={t('app.settings.usage.cards.peakDay')}
                    value={peakDay === undefined ? t('app.settings.usage.cards.none') : formatCompactTokens(peakDay.inputTokens + peakDay.outputTokens)}
                    helper={peakDay === undefined ? undefined : dayFormatter.format(new Date(peakDay.date + 'T00:00:00'))}
                  />
                  <InsightCell
                    label={t('app.settings.usage.cards.topModel')}
                    value={topModel === undefined ? t('app.settings.usage.cards.none') : topModel.modelId}
                    helper={topModel === undefined ? undefined : formatCompactTokens(topModel.inputTokens + topModel.outputTokens)}
                  />
                  <InsightCell
                    label={t('app.settings.usage.cards.dailyAverage')}
                    value={formatCompactTokens(dailyAverage)}
                    helper={t('app.settings.usage.tooltip.requests', { count: totals.requests })}
                  />
                  {/* 〔2026-12-13 补〕the run-attributed spend (S-10 R22): the
                  workflow runs' tokens and requests, shown only when a run
                  spent anything — the per-model table carries the same spend. */}
                  {summary !== null && summary.runs.requests > 0 ? (
                    <InsightCell
                      testId="usage-insight-runs"
                      label={t('app.settings.usage.cards.workflowRuns')}
                      value={formatCompactTokens(summary.runs.inputTokens + summary.runs.outputTokens)}
                      helper={t('app.settings.usage.cards.workflowRunsHint')}
                    />
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </UsagePanel>

        {hasUsage ? (
          <UsagePanel testId="usage-heatmap-panel">
            <UsageHeatmap buckets={heatBuckets} />
          </UsagePanel>
        ) : null}

        {empty ? (
          <UsagePanel testId="usage-empty" className="p-4">
            <EmptyState
              compact
              illustration="inbox"
              title={t('app.settings.usage.empty.title')}
              description={t('app.settings.usage.empty.description')}
            />
          </UsagePanel>
        ) : null}
      </section>

      {hasUsage ? <AnalysisSection windowDays={windowDays} byModel={summary?.models ?? []} /> : null}

      <BudgetCard />
      <LocalAgentCard sessions={breakdown.data?.sessions ?? []} titleOf={titleOf} />
    </ContentColumn>
  )
}
