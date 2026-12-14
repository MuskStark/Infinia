/*
 * Delivery ledger list (card W5, ui-workflow R23/R25, specs/runs R18/R20):
 * the newest-first delivery pages of one webhook trigger or schedule — time,
 * result (已接受/已拒绝), the rejection reason code and the run id linking to
 * the run panel. 加载更多 appends the next page keyed by the previous
 * answer's `nextCursor`; without a cursor the button is gone (the same
 * pagination rule as the run history, R26). The fetcher is injected so the
 * webhook and the schedule routes share one renderer; `ledgerKey` keeps the
 * per-host cache entries apart.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueries } from '@tanstack/react-query'
import type { Delivery, DeliveryList as DeliveryPage } from '@infinia/v2-protocol'

import { formatRunStartTime } from '../list/runStatus.js'

/** One page request: the same shape both client APIs answer. */
export interface DeliveryPageParams {
  cursor?: string
  limit?: number
}

export interface DeliveryListProps {
  /** Cache identity of the ledger (`webhook:<id>` / `schedule:<id>`). */
  ledgerKey: string
  /** Fetches one page (`GET …/deliveries`); injected per host route. */
  fetchPage(params: DeliveryPageParams): Promise<DeliveryPage>
  /** Opens the run panel for an accepted delivery's run. */
  onOpenRun?: ((runId: string) => void) | undefined
  /** Page size of the first request and of every 加载更多 (default 20). */
  pageSize?: number | undefined
}

const ROW_CLASS =
  'grid grid-cols-[110px_70px_minmax(0,1fr)_minmax(0,110px)] items-center gap-2 rounded-[var(--r-sm)] px-2 py-1.5 text-[length:var(--fs-12)]'

const RESULT_CLASS =
  'inline-flex w-fit items-center whitespace-nowrap rounded-full px-2 py-[1px] text-[length:var(--fs-12)]'

const MORE_CLASS =
  'mt-2 h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50'

export function DeliveryList({ ledgerKey, fetchPage, onOpenRun, pageSize = 20 }: DeliveryListProps): ReactNode {
  const { t } = useTranslation()
  // One entry per loaded page: the head page has no cursor (same shape as the
  // run-history pages, R26).
  const [pages, setPages] = useState<readonly string[]>([])
  const queries = useQueries({
    queries: [null, ...pages].map((cursor) => ({
      queryKey: ['workflow-deliveries', ledgerKey, cursor ?? 'head'] as const,
      queryFn: () => fetchPage({ limit: pageSize, ...(cursor === null ? {} : { cursor }) }),
    })),
  })
  const items = useMemo<Delivery[]>(() => queries.flatMap((query) => query.data?.items ?? []), [queries])
  const last = queries[queries.length - 1]
  const nextCursor = last?.data?.nextCursor ?? null
  const loading = queries.every((query) => query.isPending)
  const loadingMore = queries.length > 1 && (last?.isPending ?? false)
  const failed = queries.some((query) => query.isError)

  return (
    <div data-part="delivery-list" className="mt-1 rounded-[var(--r-md)] bg-[color:var(--bg-subtle)] px-2 py-2">
      <div className={`${ROW_CLASS} text-[color:var(--text-3)]`}>
        <span>{t('app.workflow.delivery.at')}</span>
        <span>{t('app.workflow.delivery.status')}</span>
        <span>{t('app.workflow.delivery.reason')}</span>
        <span>{t('app.workflow.delivery.run')}</span>
      </div>
      {loading ? (
        <p className="px-2 py-1.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.workflow.webhook.loading')}
        </p>
      ) : failed && items.length === 0 ? (
        <div className="flex items-center gap-2 px-2 py-1.5">
          <p className="text-[length:var(--fs-12)] text-[color:var(--danger)]">{t('app.workflow.delivery.loadFailed')}</p>
          <button
            type="button"
            data-part="delivery-retry"
            onClick={() => {
              for (const query of queries) void query.refetch()
            }}
            className={MORE_CLASS + ' mt-0'}
          >
            {t('app.workflow.delivery.retry')}
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="px-2 py-1.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.workflow.delivery.empty')}
        </p>
      ) : (
        <ul className="flex flex-col">
          {items.map((delivery) => {
            const runId = delivery.runId
            return (
              <li
                key={delivery.id}
                data-part="delivery-row"
                data-delivery-id={delivery.id}
                className={ROW_CLASS + ' text-[color:var(--text-2)]'}
              >
                <span className="tabular-nums">{formatRunStartTime(t, delivery.at)}</span>
                <span
                  data-part="delivery-status"
                  data-status={delivery.status}
                  className={
                    RESULT_CLASS +
                    ' ' +
                    (delivery.status === 'accepted'
                      ? 'bg-[color:var(--success-soft)] text-[color:var(--success)]'
                      : 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]')
                  }
                >
                  {delivery.status === 'accepted'
                    ? t('app.workflow.delivery.accepted')
                    : t('app.workflow.delivery.rejected')}
                </span>
                <span className="truncate font-[family-name:var(--mono)]" title={delivery.reason}>
                  {delivery.reason ?? '—'}
                </span>
                {runId !== undefined ? (
                  onOpenRun !== undefined ? (
                    <button
                      type="button"
                      data-part="delivery-run-link"
                      data-run-id={runId}
                      onClick={() => {
                        onOpenRun(runId)
                      }}
                      className="cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[family-name:var(--mono)] text-[color:var(--accent)] underline-offset-2 hover:underline"
                    >
                      {runId}
                    </button>
                  ) : (
                    <span className="truncate font-[family-name:var(--mono)]">{runId}</span>
                  )
                ) : (
                  <span>—</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {nextCursor !== null ? (
        <button
          type="button"
          data-part="delivery-more"
          disabled={loadingMore}
          onClick={() => {
            setPages((current) => (current[current.length - 1] === nextCursor ? current : [...current, nextCursor]))
          }}
          className={MORE_CLASS}
        >
          {t('app.workflow.delivery.loadMore')}
        </button>
      ) : null}
    </div>
  )
}
