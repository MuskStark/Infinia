/*
 * Runs panel body (card E4; mounted in the builder's FloatingPanel — the
 * frame is the shell's, this component renders only the body): the watched
 * run's status chip with its spinner and elapsed time, the failure alert or
 * the completed line, the run's steps in order (RunsPanelStep) with the
 * approval card inline on the paused step, the Cancel / Run-again actions,
 * then the run history (RunHistory reuse) and the Schedules & Webhooks link.
 * The watched run's start/finish timestamps come from the history entry of
 * `liveRunId` (the live fold carries no wall-clock times).
 */
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApprovalOption } from '@infinia/v2-client'
import type { RunStatus } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { ApprovalCard } from '../../../chat/cards/ApprovalCard.js'
import { useReducedMotion } from '../../../chat/messages/useReducedMotion.js'
import { formatDuration, isRunActive, runBadgeClass, runStatusLabelKey, runTotalMs } from '../../list/runStatus.js'
import { RunHistory } from '../../run/RunHistory.js'
import { useElapsedTick } from '../../run/useRunLive.js'
import { stepOutputText } from './nodeRunStates.js'
import { RunsPanelStep } from './RunsPanelStep.js'
import { useStepTitles } from './useStepTitles.js'
import type { RunsPanelProps } from '../contracts.js'

const SPINNER_CLASS = 'h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent'

const CHIP_CLASS = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[2px] text-[length:var(--fs-12)]'

const ACTION_CLASS =
  'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[var(--r-sm)] border px-2.5 ' +
  'text-[length:var(--fs-12)] transition-colors focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 '

const CANCEL_CLASS = ACTION_CLASS + 'border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[color:var(--danger)] hover:bg-[color:var(--danger-soft)]'

const AGAIN_CLASS = ACTION_CLASS + 'border-[color:var(--accent)] bg-[color:var(--accent)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95'

const TRIGGER_CLASS =
  'mt-1 inline-flex h-7 cursor-pointer items-center self-start rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] underline-offset-2 hover:underline ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export default function RunsPanel({
  ctx,
  workflow,
  live,
  liveRunId,
  history,
  historyLoading,
  hasMoreHistory,
  canCancel,
  onStartRun,
  onCancelRun,
  onResume,
  onWatch,
  onLoadMoreHistory,
  onOpenTriggers,
}: RunsPanelProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const reducedMotion = useReducedMotion()
  const titles = useStepTitles(workflow, ctx.catalog)

  const watchedRun = liveRunId === null ? undefined : history.find((run) => run.id === liveRunId)
  const active = live !== null && isRunActive(live.status)
  const queued = live === null && liveRunId !== null
  const finished = live !== null && !isRunActive(live.status)
  const tickActive = active || queued
  const now = useElapsedTick(tickActive)

  const status: RunStatus | 'queued' | null = live === null ? (queued ? 'queued' : null) : live.status
  const elapsed =
    tickActive && watchedRun !== undefined
      ? formatDuration(t, Math.max(0, now - Date.parse(watchedRun.startedAt)))
      : null

  const approvals = useMemo(() => {
    if (live === null || live.approvals.length === 0) return null
    const resolve = (approvalId: string, decision: ApprovalOption): void => {
      const api = ctx.api
      if (api === null) return
      api.approvals.resolveApproval(approvalId, { decision }).catch(() => {
        toast.error(t('app.chat.approval.resolveFailed'))
      })
    }
    return live.approvals.map((approval) => (
      <ApprovalCard
        key={approval.approvalId}
        approval={approval}
        onResolve={(decision: ApprovalOption) => {
          resolve(approval.approvalId, decision)
        }}
      />
    ))
  }, [live, ctx.api, toast, t])

  const pausedStepId = live !== null && live.status === 'awaiting-approval' ? live.currentStep : null
  // RunHistory's prop is a mutable Run[]; the contract hands a readonly page.
  const historyRuns = useMemo(() => [...history], [history])

  const steps =
    live === null
      ? []
      : Object.entries(live.steps).map(([stepId, step], index) => {
          let durationLabel = ''
          if (step.status === 'running' && step.startedAtMs !== null) {
            durationLabel = formatDuration(t, Math.max(0, now - step.startedAtMs))
          } else if ((step.status === 'completed' || step.status === 'failed') && step.durationMs !== null) {
            durationLabel = formatDuration(t, step.durationMs)
          }
          const output = stepOutputText(step.output)
          return { stepId, index: index + 1, step, durationLabel, output, paused: pausedStepId === stepId }
        })
  const parkedApprovals = approvals !== null && pausedStepId === null ? approvals : null

  return (
    <div data-part="runs-panel" className="flex min-h-0 flex-1 flex-col">
      {live === null ? (
        <p data-part="runs-empty" className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.workflow.builder.run.empty')}
        </p>
      ) : null}

      {status !== null ? (
        <div className="flex items-center gap-2">
          <span
            data-part="runs-status-chip"
            data-status={status}
            className={`${CHIP_CLASS} ${status === 'queued' ? 'bg-[color:var(--bg-muted)] text-[color:var(--text-2)]' : runBadgeClass(status)}`}
          >
            {active || queued ? <span aria-hidden="true" className={SPINNER_CLASS} /> : null}
            {status === 'queued' ? t('app.workflow.builder.run.status.queued') : t(runStatusLabelKey(status))}
          </span>
          {elapsed !== null ? (
            <span data-part="runs-elapsed" className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
              {elapsed}
            </span>
          ) : null}
          {active && canCancel && liveRunId !== null ? (
            <button
              type="button"
              data-part="runs-cancel"
              onClick={() => {
                onCancelRun(liveRunId)
              }}
              className={`${CANCEL_CLASS} ml-auto`}
            >
              {t('app.workflow.builder.run.cancel')}
            </button>
          ) : null}
          {finished ? (
            <button type="button" data-part="runs-run-again" onClick={onStartRun} className={`${AGAIN_CLASS} ml-auto`}>
              {t('app.workflow.builder.run.runAgain')}
            </button>
          ) : null}
        </div>
      ) : null}

      {live !== null && live.error !== null ? (
        <div
          data-part="runs-error"
          className="mt-2 rounded-[var(--r-md)] border border-[color:var(--danger)] bg-[color:var(--danger-soft)] px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)]"
        >
          {t('app.workflow.run.errorLabel')}：{live.error.code} {live.error.message}
        </div>
      ) : null}
      {live !== null && live.status === 'completed' && watchedRun !== undefined ? (
        <p data-part="runs-completed" className="mt-2 text-[length:var(--fs-13)] text-[color:var(--success)]">
          {t('app.workflow.builder.run.completedIn', { duration: formatDuration(t, runTotalMs(watchedRun)) })}
        </p>
      ) : null}

      {steps.length > 0 ? (
        <ol data-part="runs-steps" className="mt-3 flex flex-col">
          {steps.map((entry) => (
            <RunsPanelStep
              key={entry.stepId}
              stepId={entry.stepId}
              index={entry.index}
              title={titles(entry.stepId)}
              status={entry.step.status}
              awaitingApproval={entry.paused}
              current={live?.currentStep === entry.stepId}
              pulse={entry.step.status === 'running' && !entry.paused && !reducedMotion}
              durationLabel={entry.durationLabel}
              outputText={entry.output.text}
              outputTruncated={entry.output.truncated}
              approvalCards={entry.paused ? approvals : null}
            />
          ))}
        </ol>
      ) : null}
      {parkedApprovals !== null ? <div className="mt-2">{parkedApprovals}</div> : null}

      <RunHistory
        runs={historyRuns}
        viewedRunId={liveRunId}
        onSelect={onWatch}
        onResume={onResume}
        resumeBusyRunId={null}
        nextCursor={hasMoreHistory ? 'more' : null}
        onLoadMore={onLoadMoreHistory}
        loadingMore={historyLoading}
      />

      <button type="button" data-part="runs-triggers" onClick={onOpenTriggers} className={TRIGGER_CLASS}>
        {t('app.workflow.builder.run.triggers')}
      </button>
    </div>
  )
}
