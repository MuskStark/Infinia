// Run history (card F3.2; ui-workflow R7 as revised by R26): startedAt-
// descending entries — status dot, trigger word, local start time, total wall
// time — with a search box that filters only the already-loaded entries (the
// placeholder says so). 加载更多 continues from the last answer's
// `nextCursor` and disappears once the history is exhausted. Clicking an
// entry switches the run panel to that run's snapshot; only `failed` entries
// carry the 续跑 button (R29), resuming via `POST /runs/:id/resume`.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Run } from '@infinia/v2-protocol'

import { formatDuration, formatRunStartTime, runDotTone, runStatusLabelKey, runTotalMs } from '../list/runStatus.js'
import { RunStatusDot } from '../list/RunStatusDot.js'

export interface RunHistoryProps {
  /** The workflow's runs, newest first (`GET /workflows/:id/runs`). */
  runs: Run[]
  /** The run the panel currently shows. */
  viewedRunId: string | null
  onSelect(runId: string): void
  /** The 续跑 action; busy while the resume request is in flight. */
  onResume(runId: string): void
  resumeBusyRunId: string | null
  /** The last page's `nextCursor`; null = history exhausted, no button (R26). */
  nextCursor: string | null
  /** The 加载更多 action (appends the next page). */
  onLoadMore(): void
  /** True while the next page request is in flight. */
  loadingMore: boolean
}

const TRIGGER_KEYS: Record<NonNullable<Run['trigger']>, 'app.workflow.trigger.manual' | 'app.workflow.trigger.schedule' | 'app.workflow.trigger.tool' | 'app.workflow.trigger.webhook'> = {
  manual: 'app.workflow.trigger.manual',
  schedule: 'app.workflow.trigger.schedule',
  tool: 'app.workflow.trigger.tool',
  webhook: 'app.workflow.trigger.webhook',
}

const SEARCH_CLASS =
  'h-8 w-full max-w-[280px] rounded-[var(--r-md)] border border-[color:var(--border)] ' +
  'bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text)] ' +
  'placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ROW_CLASS =
  'flex w-full cursor-pointer items-center gap-2.5 rounded-[var(--r-md)] border-0 ' +
  'bg-transparent px-2.5 py-2 text-left transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const MAIN_CLASS = 'text-[length:var(--fs-13)] text-[color:var(--text)]'

const SUB_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

export function RunHistory({
  runs,
  viewedRunId,
  onSelect,
  onResume,
  resumeBusyRunId,
  nextCursor,
  onLoadMore,
  loadingMore,
}: RunHistoryProps): ReactNode {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  // The haystack is the entry's visible text only — status word, trigger
  // word and the local start time (no full-text history search in first tier).
  const visible =
    needle === ''
      ? runs
      : runs.filter((run) => {
          const trigger = run.trigger === undefined ? '' : t(TRIGGER_KEYS[run.trigger])
          const haystack = [
            t(runStatusLabelKey(run.status)),
            trigger,
            formatRunStartTime(t, run.startedAt),
          ]
            .join(' ')
            .toLowerCase()
          return haystack.includes(needle)
        })

  return (
    <section data-part="run-history" className="mt-8">
      <div className="flex items-center gap-3">
        <h2 className="shrink-0 text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
          {t('app.workflow.history.title')}
        </h2>
        <input
          type="search"
          data-part="run-history-search"
          value={query}
          placeholder={t('app.workflow.history.search')}
          aria-label={t('app.workflow.history.search')}
          onChange={(event) => {
            setQuery(event.target.value)
          }}
          className={SEARCH_CLASS}
        />
      </div>
      {visible.length === 0 ? (
        <p data-part="run-history-empty" className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.workflow.history.empty')}
        </p>
      ) : (
        <ul className="mt-2 flex flex-col gap-0.5">
          {visible.map((run) => {
            const active = viewedRunId === run.id
            return (
              <li key={run.id} data-part="run-history-item">
                <div
                  data-active={active ? 'true' : 'false'}
                  className={ROW_CLASS + (active ? ' bg-[color:var(--bg-subtle)]' : '')}
                >
                  <button
                    type="button"
                    data-part="run-history-open"
                    data-run-id={run.id}
                    onClick={() => {
                      onSelect(run.id)
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0 text-left focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
                  >
                    <RunStatusDot tone={runDotTone(run.status)} label={t(runStatusLabelKey(run.status))} />
                    <span className="min-w-0">
                      <span className={`block ${MAIN_CLASS}`}>
                        {run.trigger === undefined ? '' : t(TRIGGER_KEYS[run.trigger])}
                        {' · '}
                        {formatRunStartTime(t, run.startedAt)}
                      </span>
                      <span className={`block ${SUB_CLASS}`}>
                        {formatDuration(t, runTotalMs(run))}
                        {run.resumedFrom !== undefined
                          ? ` · ${t('app.workflow.run.resumedFrom', { id: run.resumedFrom })}`
                          : ''}
                      </span>
                    </span>
                  </button>
                  {run.status === 'failed' ? (
                    <button
                      type="button"
                      data-part="run-history-resume"
                      data-run-id={run.id}
                      disabled={resumeBusyRunId !== null}
                      onClick={() => {
                        onResume(run.id)
                      }}
                      className="h-7 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-12)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {t('app.workflow.run.resume')}
                    </button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {nextCursor !== null ? (
        <button
          type="button"
          data-part="run-history-more"
          disabled={loadingMore}
          onClick={onLoadMore}
          className="mt-2 h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('app.workflow.history.loadMore')}
        </button>
      ) : null}
    </section>
  )
}
