/*
 * One step row of the builder's Runs panel (card E4): the numbered circle
 * coloured by status, the node title, the status badge and the measured
 * duration, a collapsible "Step result" pre (max-height 180px; the
 * "(result truncated)" tag appears when the serialized output was cut) and —
 * while the run waits on this step's approval — the approval card inline.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RunStepStatus } from '@infinia/v2-protocol'

import { STEP_BADGE_CLASS, stepStatusLabelKey } from '../../list/runStatus.js'

export interface RunsPanelStepProps {
  stepId: string
  /** 1-based position in the watched run. */
  index: number
  title: string
  status: RunStepStatus
  /** True while the run is paused on this step's approval (R154 tones). */
  awaitingApproval: boolean
  /** The run's current step (highlight ring + the approval slot). */
  current: boolean
  /** Pulse the number circle (running and motion allowed). */
  pulse: boolean
  /** Localized duration; '' while unknown (pending/skipped/snapshot steps). */
  durationLabel: string
  /** Serialized step output; '' when the step produced none. */
  outputText: string
  /** True when the output text was cut at the 16 KB limit. */
  outputTruncated: boolean
  /** The approval cards for the paused step; null when nothing waits here. */
  approvalCards: ReactNode | null
}

const CIRCLE_CLASS: Record<RunStepStatus, string> = {
  pending: 'bg-[color:var(--bg-muted)] text-[color:var(--text-2)]',
  running: 'bg-[color:var(--info-soft)] text-[color:var(--info)]',
  completed: 'bg-[color:var(--success-soft)] text-[color:var(--success)]',
  failed: 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]',
  skipped: 'bg-[color:var(--bg-muted)] text-[color:var(--text-3)]',
}

const ROW_CLASS =
  'grid grid-cols-[26px_1fr_auto] items-start gap-2.5 rounded-[var(--r-md)] border ' +
  'border-[color:var(--border)] bg-[color:var(--bg)] px-3 py-2.5'

const TOGGLE_CLASS =
  'mt-1.5 inline-flex h-6 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 ' +
  'bg-transparent px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] ' +
  'hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export function RunsPanelStep({
  stepId,
  index,
  title,
  status,
  awaitingApproval,
  current,
  pulse,
  durationLabel,
  outputText,
  outputTruncated,
  approvalCards,
}: RunsPanelStepProps): ReactNode {
  const { t } = useTranslation()
  const [resultOpen, setResultOpen] = useState(false)
  // R154 (card V-H): the paused step wears the warning soft pair, like the
  // run page's step cards — running keeps info, failed danger.
  const tone = awaitingApproval
    ? 'bg-[color:var(--warning-soft)] text-[color:var(--warning)]'
    : CIRCLE_CLASS[status]
  const badgeTone = awaitingApproval
    ? 'bg-[color:var(--warning-soft)] text-[color:var(--warning)]'
    : STEP_BADGE_CLASS[status]
  const badgeText = awaitingApproval
    ? t('app.workflow.runStatus.awaiting-approval')
    : t(stepStatusLabelKey(status))
  const approvalHere = current && approvalCards !== null
  return (
    <li data-part="panel-step-item">
      <div
        data-part="panel-step"
        data-step-id={stepId}
        data-status={awaitingApproval ? 'awaiting-approval' : status}
        data-current={current ? 'true' : 'false'}
        className={ROW_CLASS + (current ? ' border-[color:var(--border-strong)] shadow-[var(--shadow-sm)]' : '')}
      >
        <span
          aria-hidden="true"
          className={
            'grid h-[22px] w-[22px] place-items-center rounded-full text-[length:var(--fs-12)] ' +
            tone +
            (pulse ? ' animate-pulse' : '')
          }
        >
          {index}
        </span>
        <div className="min-w-0">
          <p className="text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]">{title}</p>
          {outputText !== '' ? (
            <button
              type="button"
              data-part="panel-step-toggle"
              data-step-id={stepId}
              aria-expanded={resultOpen}
              onClick={() => {
                setResultOpen((open) => !open)
              }}
              className={TOGGLE_CLASS}
            >
              <span aria-hidden="true">{resultOpen ? '▾' : '▸'}</span>
              {t('app.workflow.builder.run.stepResult')}
            </button>
          ) : null}
          {resultOpen && outputText !== '' ? (
            <div data-part="panel-step-result" data-step-id={stepId} className="mt-1">
              <pre
                className="max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-2.5 py-2 font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)]"
              >
                {outputText}
              </pre>
              {outputTruncated ? (
                <p data-part="panel-step-result-truncated" className="mt-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                  {t('app.workflow.builder.run.resultTruncated')}
                </p>
              ) : null}
            </div>
          ) : null}
          {approvalHere ? approvalCards : null}
        </div>
        <div className="flex flex-none items-center gap-2 pt-0.5">
          {durationLabel !== '' ? (
            <span data-part="panel-step-duration" className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
              {durationLabel}
            </span>
          ) : null}
          <span
            data-part="panel-step-badge"
            data-status={awaitingApproval ? 'awaiting-approval' : status}
            className={
              'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-[2px] text-[length:var(--fs-12)] ' +
              badgeTone
            }
          >
            {badgeText}
          </span>
        </div>
      </div>
    </li>
  )
}
