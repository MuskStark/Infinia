/*
 * The analysis section and the 本地智能体观测 card of the usage page
 * (specs/web R93 〔2026-12-13 修订〕). Both read
 * `GET /api/v1/usage/breakdown` (S-15 R41b): the five analysis controls —
 * group (model / provider), metric (tokens / requests), Top N, chart and
 * granularity — drive a real chart over the day × model rows, and the
 * observation card lists the per-session turns or spend. Nothing here is
 * rendered disabled.
 */
import type { ReactNode } from 'react'
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ApiError } from '@infinia/v2-client'
import type { UsageBreakdown, UsageDay, UsageModelUsage } from '@infinia/v2-protocol'

import { Button, EmptyState, SegmentedControl, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@infinia/v2-ui'

import { useOptionalApi } from '../../../chat/session/api.js'
import { MODELS_QUERY_KEY, PROVIDERS_QUERY_KEY, fetchAllPages } from '../../../chat/header/useSessionModelAndSandbox.js'
import { formatCompactTokens } from '../../usageStore.js'
import { buildAnalysis, SERIES_COLORS, type AnalysisResult, type ChartKind, type Granularity, type GroupBy, type Metric } from './analysisModel.js'
import { formatCost, formatCosts } from './costFormat.js'
import { InsightCell, UsagePanel, UsagePanelTitle } from './primitives.js'
import { UsageChart } from './UsageChart.js'

const TABLE_CELL_CLASS = 'py-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]'
const TABLE_HEAD_CLASS = 'py-2 text-[length:var(--fs-12)] font-normal text-[color:var(--text-3)]'
const TOP_CHOICES = [5, 10, 20] as const

export const USAGE_BREAKDOWN_QUERY_KEY = ['usage', 'breakdown'] as const

/** The day × model and per-session rows (S-15 R41b); disabled without an Api. */
function useUsageBreakdown(api: ReturnType<typeof useOptionalApi>) {
  return useQuery<UsageBreakdown, ApiError>({
    queryKey: USAGE_BREAKDOWN_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('the usage breakdown requires an ApiProvider above the component.')
      return api.system.getUsageBreakdown({}, { signal })
    },
    enabled: api !== null,
  })
}

/** `modelId → provider name` for the provider grouping; empty while loading. */
function useProviderNames(api: ReturnType<typeof useOptionalApi>): (modelId: string) => string | undefined {
  const enabled = api !== null
  const providers = useQuery({
    queryKey: PROVIDERS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('the provider grouping requires an ApiProvider above the component.')
      return fetchAllPages((cursor, pageSignal) => api.providers.listProviders({ cursor }, { signal: pageSignal }), signal)
    },
    enabled,
  })
  const models = useQuery({
    queryKey: MODELS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('the provider grouping requires an ApiProvider above the component.')
      return fetchAllPages((cursor, pageSignal) => api.providers.listModels({ cursor }, { signal: pageSignal }), signal)
    },
    enabled,
  })
  return useMemo(() => {
    const names = new Map((providers.data ?? []).map((provider) => [provider.id, provider.name]))
    const byModel = new Map((models.data ?? []).map((model) => [model.id, names.get(model.providerId)]))
    return (modelId: string): string | undefined => byModel.get(modelId)
  }, [providers.data, models.data])
}

/** The analysis section (R93 〔2026-12-13 修订〕): every control drives the chart. */
export function AnalysisSection({
  windowDays,
  byModel,
}: {
  windowDays: UsageDay[]
  byModel: UsageModelUsage[]
}): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const breakdown = useUsageBreakdown(api)
  const providerOf = useProviderNames(api)
  const [groupBy, setGroupBy] = useState<GroupBy>('model')
  const [metric, setMetric] = useState<Metric>('tokens')
  const [top, setTop] = useState<number>(10)
  const [chart, setChart] = useState<ChartKind>('bar')
  const [granularity, setGranularity] = useState<Granularity>('daily')
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())

  const windowDates = useMemo(() => new Set(windowDays.map((row) => row.date)), [windowDays])
  const modelDays = useMemo(
    () => (breakdown.data?.modelDays ?? []).filter((day) => windowDates.has(day.date)),
    [breakdown.data, windowDates],
  )
  const analysis = useMemo<AnalysisResult>(
    () => buildAnalysis(modelDays, { groupBy, metric, top, granularity, providerOf }),
    [modelDays, groupBy, metric, top, granularity, providerOf],
  )
  const metricLabel = t(metric === 'tokens' ? 'app.settings.usage.metric.tokens' : 'app.settings.usage.metric.requests')

  const toggleGroup = (group: string): void => {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(group)) next.delete(group)
      else next.add(group)
      return next
    })
  }

  return (
    <section data-part="usage-analysis" data-testid="usage-analysis" className="flex min-w-0 flex-col gap-3" aria-label={t('app.settings.usage.analysis')}>
      <div className="min-w-0">
        <h3 className="text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">{t('app.settings.usage.analysis')}</h3>
        <div className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{t('app.settings.usage.breakdownDescription')}</div>
      </div>
      <UsagePanel testId="usage-analysis-panel">
        <div className="flex min-w-0 flex-wrap items-end gap-3 border-b border-[color:var(--border)] p-3">
          <AnalysisControl label={t('app.settings.usage.explore.groupBy')}>
            <Select value={groupBy} onValueChange={(value) => setGroupBy(value === 'provider' ? 'provider' : 'model')}>
              <SelectTrigger size="sm" className="w-full" aria-label={t('app.settings.usage.explore.groupBy')} data-testid="usage-analysis-group">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="model">{t('app.settings.usage.groupBy.model')}</SelectItem>
                <SelectItem value="provider">{t('app.settings.usage.groupBy.provider')}</SelectItem>
              </SelectContent>
            </Select>
          </AnalysisControl>
          <AnalysisControl label={t('app.settings.usage.explore.metric')}>
            <Select value={metric} onValueChange={(value) => setMetric(value === 'requests' ? 'requests' : 'tokens')}>
              <SelectTrigger size="sm" className="w-full" aria-label={t('app.settings.usage.explore.metric')} data-testid="usage-analysis-metric">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="tokens">{t('app.settings.usage.metric.tokens')}</SelectItem>
                <SelectItem value="requests">{t('app.settings.usage.metric.requests')}</SelectItem>
              </SelectContent>
            </Select>
          </AnalysisControl>
          <AnalysisControl label={t('app.settings.usage.explore.top')}>
            <Select value={String(top)} onValueChange={(value) => setTop(Number(value))}>
              <SelectTrigger size="sm" className="w-full" aria-label={t('app.settings.usage.explore.top')} data-testid="usage-analysis-top">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TOP_CHOICES.map((choice) => (
                  <SelectItem key={choice} value={String(choice)}>
                    {choice}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </AnalysisControl>
          <AnalysisControl label={t('app.settings.usage.explore.chart')}>
            <div role="group" aria-label={t('app.settings.usage.explore.chart')} className="flex gap-1">
              {(['bar', 'line', 'pie'] as const).map((candidate) => (
                <Button
                  key={candidate}
                  type="button"
                  variant={candidate === chart ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={candidate === chart}
                  data-testid={`usage-analysis-chart-${candidate}`}
                  onClick={() => setChart(candidate)}
                >
                  {t(candidate === 'bar' ? 'app.settings.usage.chart.bar' : candidate === 'line' ? 'app.settings.usage.chart.line' : 'app.settings.usage.chart.pie')}
                </Button>
              ))}
            </div>
          </AnalysisControl>
          <AnalysisControl label={t('app.settings.usage.explore.granularity')}>
            <SegmentedControl
              size="sm"
              data-testid="usage-analysis-granularity"
              options={[
                { value: 'daily', label: t('app.settings.usage.rollup.daily') },
                { value: 'weekly', label: t('app.settings.usage.rollup.weekly') },
                { value: 'monthly', label: t('app.settings.usage.rollup.monthly') },
                { value: 'total', label: t('app.settings.usage.rollup.total') },
              ]}
              value={granularity}
              onValueChange={(value) => setGranularity(value as Granularity)}
            />
          </AnalysisControl>
        </div>
        <div className="p-4" data-testid="usage-analysis-plot">
          {analysis.groups.length === 0 ? (
            <EmptyState compact title={t('app.settings.usage.noBreakdown')} description={t('app.settings.usage.noBreakdownDescription')} />
          ) : (
            <>
              <UsageChart kind={chart} result={analysis} hidden={hidden} />
              <div data-part="usage-legend" className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
                {analysis.groups.map((group, index) => (
                  <button
                    key={group}
                    type="button"
                    aria-pressed={!hidden.has(group)}
                    data-testid="usage-legend-item"
                    onClick={() => toggleGroup(group)}
                    className={`flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text-2)] ${hidden.has(group) ? 'opacity-40' : ''}`}
                  >
                    <span aria-hidden="true" className="size-2 rounded-full" style={{ background: SERIES_COLORS[index % SERIES_COLORS.length] }} />
                    {group}
                    <span className="text-[color:var(--text-3)]">
                      {formatCompactTokens(analysis.totals[group] ?? 0)} {metricLabel}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <AggregateTables windowDays={windowDays} byModel={byModel} />
      </UsagePanel>
    </section>
  )
}

/**
 * The aggregate tables behind the chart (the same rows the card always had),
 * each with its 花费 column (R169 ⑥): the per-model row shows its `cost` when
 * the model is priced (blank otherwise); the per-day row shows its
 * per-currency rows joined (`¥5 · $1.2`). Each session's own cost rides the
 * 本地智能体观测 card below (`LocalAgentCard`), with the session's title.
 */
function AggregateTables({
  windowDays,
  byModel,
}: {
  windowDays: UsageDay[]
  byModel: UsageModelUsage[]
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-testid="usage-tables" className="flex flex-col border-t border-[color:var(--border)]">
      <div className="border-b border-[color:var(--border)] p-3 pb-2">
        <UsageTableTitle text={t('app.settings.usage.table.byDay')} />
        <Table data-part="usage-table" data-dimension="day">
          <TableHeader>
            <TableRow>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.date')}</TableHead>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.input')}</TableHead>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.output')}</TableHead>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.turns')}</TableHead>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.cost')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {windowDays.map((row) => (
              <TableRow key={row.date} data-part="usage-row" data-day={row.date}>
                <TableCell className={TABLE_CELL_CLASS}>{row.date}</TableCell>
                <TableCell className={TABLE_CELL_CLASS}>{formatCompactTokens(row.inputTokens)}</TableCell>
                <TableCell className={TABLE_CELL_CLASS}>{formatCompactTokens(row.outputTokens)}</TableCell>
                <TableCell className={TABLE_CELL_CLASS}>{String(row.turns)}</TableCell>
                <TableCell className={TABLE_CELL_CLASS}>{formatCosts(row.costs, ' · ')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="p-3">
        <UsageTableTitle text={t('app.settings.usage.table.byModel')} />
        <Table data-part="usage-table" data-dimension="model">
          <TableHeader>
            <TableRow>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.model')}</TableHead>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.input')}</TableHead>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.output')}</TableHead>
              <TableHead className={TABLE_HEAD_CLASS}>{t('app.settings.usage.table.cost')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {byModel.map((row) => (
              <TableRow key={row.modelId} data-part="usage-row" data-model={row.modelId}>
                <TableCell className={TABLE_CELL_CLASS}>{row.modelId}</TableCell>
                <TableCell className={TABLE_CELL_CLASS}>{formatCompactTokens(row.inputTokens)}</TableCell>
                <TableCell className={TABLE_CELL_CLASS}>{formatCompactTokens(row.outputTokens)}</TableCell>
                <TableCell className={TABLE_CELL_CLASS}>{row.cost ? formatCost(row.cost) : ''}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}


function UsageTableTitle({ text }: { text: string }): ReactNode {
  return <div className="mb-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{text}</div>
}

function AnalysisControl({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** Appends the session's cost to a helper line when the session has one. */
function withCost(helper: string, cost: string): string {
  return cost === '' ? helper : `${helper} · ${cost}`
}

/**
 * 本地智能体观测 (R93 〔2026-12-13 修订〕): this product's sessions ARE its
 * local agents — the card lists each session's reported turns or its own
 * token spend, straight from the per-session rows of the breakdown.
 */
export function LocalAgentCard({ sessions, titleOf }: { sessions: UsageBreakdown['sessions']; titleOf: (sessionId: string) => string | undefined }): ReactNode {
  const { t } = useTranslation()
  const [scope, setScope] = useState<'turn' | 'session-cost'>('turn')
  const rows = sessions.slice(0, 10)
  const empty = rows.length === 0
  return (
    <UsagePanel testId="usage-local-agent">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--border)] p-3">
        <UsagePanelTitle>{t('app.settings.usage.local.title')}</UsagePanelTitle>
        <SegmentedControl
          size="sm"
          data-testid="usage-local-scope"
          options={[
            { value: 'turn', label: t('app.settings.usage.local.turns') },
            { value: 'session-cost', label: t('app.settings.usage.local.sessionCost') },
          ]}
          value={scope}
          onValueChange={(value) => setScope(value === 'session-cost' ? 'session-cost' : 'turn')}
        />
      </div>
      <p className="px-3 py-2 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{t('app.settings.usage.local.turnHint')}</p>
      {empty ? (
        <p data-testid="usage-local-empty" className="p-3 text-[length:var(--fs-14)] text-[color:var(--text-3)]">
          {t('app.settings.usage.local.empty')}
        </p>
      ) : (
        <div data-testid="usage-local-rows" data-scope={scope} className="grid grid-cols-2 gap-px border-t border-[color:var(--border)] sm:grid-cols-3 lg:grid-cols-5">
          {rows.map((row) => (
            <InsightCell
              key={row.sessionId}
              label={titleOf(row.sessionId) ?? t('app.settings.usage.local.unnamed')}
              value={formatCompactTokens(scope === 'turn' ? row.turns : row.inputTokens + row.outputTokens)}
              helper={
                // R169 ⑥〔2026-12-26 补〕: the session's own cost rides both
                // scopes when it has one (absent = nothing priced).
                withCost(
                  scope === 'turn'
                    ? t('app.settings.usage.tooltip.requests', { count: row.requests })
                    : `${t('app.settings.usage.table.turns')} ${row.turns} · ${t('app.settings.usage.metric.requests')} ${row.requests}`,
                  formatCosts(row.costs, ' · '),
                )
              }
            />
          ))}
        </div>
      )}
    </UsagePanel>
  )
}
