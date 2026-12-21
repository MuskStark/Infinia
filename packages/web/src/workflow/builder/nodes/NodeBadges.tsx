/*
 * The builder card's badges (card E2): the orange alert circle top-left when
 * required inputs are missing, and the run-status badge top-right (running
 * spinner in the accent, completed green check, failed red cross, skipped
 * grey). Labels come from i18n only.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { NodeRunState } from '../contracts.js'
import { AlertIcon, CheckIcon, CrossIcon } from './icons.js'

const ALERT_CLASS =
  'absolute -left-2 -top-2 grid h-5 w-5 place-items-center rounded-full text-[color:var(--text-on-accent)]'

/** Orange alert circle top-left; tooltip "{n} required input(s) missing". */
export function MissingInputsBadge({ count }: { count: number }): ReactNode {
  const { t } = useTranslation()
  return (
    <span
      data-part="builder-node-missing"
      role="img"
      aria-label={t('app.workflow.builder.badge.missing', { n: count })}
      title={t('app.workflow.builder.badge.missing', { n: count })}
      className={ALERT_CLASS + ' bg-[color:var(--accent)]'}
    >
      <AlertIcon />
    </span>
  )
}

const STATUS_LABEL_KEY: Record<NodeRunState['status'], string> = {
  running: 'app.workflow.builder.runState.running',
  completed: 'app.workflow.builder.runState.completed',
  failed: 'app.workflow.builder.runState.failed',
  skipped: 'app.workflow.builder.runState.skipped',
}

const BADGE_SIZE = 16

/** Run-status badge top-right for the watched run's step states. */
export function RunStatusBadge({ state }: { state: NodeRunState }): ReactNode {
  const { t } = useTranslation()
  const label = t(STATUS_LABEL_KEY[state.status])
  return (
    <span
      data-part="builder-node-run-state"
      data-status={state.status}
      role="img"
      aria-label={label}
      title={label}
      className="absolute -right-2 -top-2 grid place-items-center rounded-full border border-[color:var(--bg)] bg-[color:var(--bg)] shadow-[var(--shadow-sm)]"
      style={{ width: BADGE_SIZE, height: BADGE_SIZE }}
    >
      {state.status === 'running' ? (
        <span
          className="animate-spin rounded-full border-[2px] border-[color:var(--accent)] border-t-transparent"
          style={{ width: BADGE_SIZE - 6, height: BADGE_SIZE - 6 }}
        />
      ) : state.status === 'completed' ? (
        <span className="text-[color:var(--success)]">
          <CheckIcon />
        </span>
      ) : state.status === 'failed' ? (
        <span className="text-[color:var(--danger)]">
          <CrossIcon />
        </span>
      ) : (
        <span className="rounded-full bg-[color:var(--text-3)]" style={{ width: 6, height: 6 }} />
      )}
    </span>
  )
}
