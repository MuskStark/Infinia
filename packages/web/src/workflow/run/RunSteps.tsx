// Step cards (card F3.2; design wf-light.png `.wstep` + `.badge`): one row
// card per plan step — number circle, node label, one-line output summary and
// the status pill with the measured duration. The in-progress card pulses
// unless the user asks for reduced motion; the approval cards (F2.8 reuse)
// render underneath the step they pause (ui-workflow 事件映射).
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RunStepStatus } from '@infinia/v2-protocol'

import { STEP_BADGE_CLASS, stepStatusLabelKey } from '../list/runStatus.js'

export interface RunStepDisplay {
  stepId: string
  /** 1-based plan position (the circle number). */
  index: number
  label: string
  status: RunStepStatus
  /** True while the run is paused on this step's approval. */
  awaitingApproval: boolean
  outputLine: string
  /** Localized duration, or '' while it is not shown (pending/skipped). */
  durationLabel: string
  /** Pulse the number circle (running and motion allowed). */
  pulse: boolean
}

export interface RunStepsProps {
  steps: RunStepDisplay[]
  /** The `run.updated.currentStep` id, when the run is in flight. */
  currentStepId: string | null
  /**
   * The F2.8 approval cards for the paused step; rendered under the card the
   * run is waiting on. Pass null when nothing is pending (the page then
   * parks them below the list if a current step is unknown).
   */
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

export function RunSteps({ steps, currentStepId, approvalCards }: RunStepsProps): ReactNode {
  const { t } = useTranslation()
  return (
    <ol data-part="run-steps" className="mt-3 flex flex-col">
      {steps.map((step) => {
        const highlight = currentStepId === step.stepId
        // R154 (card V-H): the awaiting-approval step wears the warning soft
        // pair, not the brand accent — running keeps info, failed danger.
        const circleTone = step.awaitingApproval
          ? 'bg-[color:var(--warning-soft)] text-[color:var(--warning)]'
          : CIRCLE_CLASS[step.status]
        const badgeTone = step.awaitingApproval
          ? 'bg-[color:var(--warning-soft)] text-[color:var(--warning)]'
          : STEP_BADGE_CLASS[step.status]
        const badgeText = step.awaitingApproval
          ? t('app.workflow.runStatus.awaiting-approval')
          : step.durationLabel === '' || step.status === 'skipped'
            ? t(stepStatusLabelKey(step.status))
            : `${t(stepStatusLabelKey(step.status))} · ${step.durationLabel}`
        const approvalHere = approvalCards !== null && highlight
        return (
          <li key={step.stepId} data-part="run-step-item">
            <div
              data-part="run-step"
              data-step-id={step.stepId}
              data-status={step.status}
              data-current={highlight ? 'true' : 'false'}
              className={
                ROW_CLASS +
                (highlight ? ' border-[color:var(--border-strong)] shadow-[var(--shadow-sm)]' : '')
              }
            >
              <span
                aria-hidden="true"
                className={
                  'grid h-[22px] w-[22px] place-items-center rounded-full text-[length:var(--fs-12)] ' +
                  circleTone +
                  (step.pulse ? ' animate-pulse' : '')
                }
              >
                {step.index}
              </span>
              <div className="min-w-0">
                <p className="text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]">{step.label}</p>
                {step.outputLine !== '' ? (
                  <p
                    data-part="run-step-output"
                    className="mt-1 truncate font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)]"
                    title={step.outputLine}
                  >
                    {step.outputLine}
                  </p>
                ) : null}
              </div>
              <span
                data-part="run-step-badge"
                data-status={step.awaitingApproval ? 'awaiting-approval' : step.status}
                className={
                  'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-[2px] text-[length:var(--fs-12)] ' +
                  badgeTone
                }
              >
                {badgeText}
              </span>
            </div>
            {approvalHere ? approvalCards : null}
          </li>
        )
      })}
    </ol>
  )
}
