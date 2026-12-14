/*
 * Workflow run panel (card F3.2, /workflows/:id; visual source the ui-v1 mockup (archived outside the repository)
 * screens/wf-light.png): the secondary list bar beside the panel — run record
 * header (trigger, start time, attempt number), the plan's step cards with
 * live status/duration/output, the F2.8 approval card under the paused step,
 * and the run history with switch + resume. Top actions: 运行 (opens the F3.3
 * form card mounted through `renderRunForm` — runs never start with empty
 * input behind the user's back; without the slot the button falls back to the
 * `onRun` override), 编辑 (first-tier JSON source editor, R3) and 取消 while
 * a run is active (R5).
 *
 * Live updates ride a run-scoped SSE subscription (`useRunStream`, folded by
 * `useRunLive`); a history entry view is a snapshot and never subscribes.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ApiError, type Api, type ApprovalOption } from '@infinia/v2-client'
import type { Run, RunList, Workflow, WorkflowList } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { ApprovalCard } from '../../chat/cards/ApprovalCard.js'
import { useReducedMotion } from '../../chat/messages/useReducedMotion.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { ContentColumn } from '../../app/ContentColumn.js'
import { PageScroll } from '../../app/PageScroll.js'
import {
  formatDuration,
  formatRunStartTime,
  isRunActive,
  runBadgeClass,
  runStatusLabelKey,
  summarizeStepOutput,
  workflowDiagnostics,
  type WorkflowDiagnostic,
} from '../list/runStatus.js'
import {
  requireWorkflowApi,
  useWorkflowListData,
  workflowRunsKey,
  WORKFLOW_LATEST_RUN_KEY,
  WORKFLOWS_QUERY_KEY,
} from '../list/useWorkflowList.js'
import { WorkflowListBar } from '../list/WorkflowListBar.js'
import { useRunStream, type RunStreamConnect } from './runStream.js'
import { RunHistory } from './RunHistory.js'
import { RunSteps, type RunStepDisplay } from './RunSteps.js'
import { SourceEditor } from './SourceEditor.js'
import { applyRunEvent, runLiveFromSnapshot, useElapsedTick, type RunLiveState } from './useRunLive.js'

/**
 * What the F3.3 run-form card receives through the `renderRunForm` slot.
 * The shape mirrors the form card's own props (`RunFormProps`) so the route
 * adapter is a one-liner: the panel owns the open flag, the card submits
 * `POST /workflows/:id/runs` itself and reports back.
 */
export interface RunFormSlotProps {
  /** The loaded workflow; `start.inputs` drives the form fields. */
  workflow: Workflow
  /** Call with the accepted run's id (202); the panel switches to it. */
  onStarted(runId: string): void
  /** Dismiss the form; the panel closes the slot. */
  onClose(): void
}

export interface WorkflowRunPageProps {
  workflowId: string
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
  /** Overrides the run SSE transport (tests inject a fake). */
  connect?: RunStreamConnect | undefined
  /** The F3.3 run-form slot; the route always mounts it — running must go
   *  through the form, even when the workflow defines no inputs. */
  renderRunForm?: ((slot: RunFormSlotProps) => ReactNode) | undefined
  /** Override for the 运行 button when no form card is mounted (tests). */
  onRun?: (() => void) | undefined
}

const TRIGGER_KEYS: Record<NonNullable<Run['trigger']>, 'app.workflow.trigger.manual' | 'app.workflow.trigger.schedule' | 'app.workflow.trigger.tool'> = {
  manual: 'app.workflow.trigger.manual',
  schedule: 'app.workflow.trigger.schedule',
  tool: 'app.workflow.trigger.tool',
}

const PILL_CLASS =
  'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-[2px] text-[length:var(--fs-12)]'

const ACTION_BUTTON_CLASS =
  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--r-md)] border px-3 ' +
  'text-[length:var(--fs-13)] transition-colors focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 '

const PRIMARY_BUTTON =
  ACTION_BUTTON_CLASS +
  'border-[color:var(--accent)] bg-[color:var(--accent)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95'

const SECONDARY_BUTTON =
  ACTION_BUTTON_CLASS +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]'

const DANGER_BUTTON =
  ACTION_BUTTON_CLASS +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[color:var(--danger)] hover:bg-[color:var(--danger-soft)]'

export function WorkflowRunPage({
  workflowId,
  api: apiProp,
  connect,
  renderRunForm,
  onRun,
}: WorkflowRunPageProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const reducedMotion = useReducedMotion()

  const workflowQuery = useQuery<Workflow, ApiError>({
    queryKey: ['workflow', workflowId],
    enabled: api !== null,
    queryFn: ({ signal }) => requireWorkflowApi(api).workflows.getWorkflow(workflowId, { signal }),
  })
  const historyQuery = useQuery<RunList, ApiError>({
    queryKey: workflowRunsKey(workflowId),
    enabled: api !== null,
    queryFn: ({ signal }) => requireWorkflowApi(api).workflows.listRuns(workflowId, { limit: 20 }, { signal }),
  })
  const history = useMemo(() => historyQuery.data?.items ?? [], [historyQuery.data])
  const latestRun = history[0]
  const latestRunId = latestRun?.id ?? null

  // The live fold belongs to the latest run; the re-fold keys on the run id
  // so replayed or refetched snapshots of the same run never clobber live
  // state mid-run.
  const [live, setLive] = useState<RunLiveState | null>(null)
  useEffect(() => {
    const snapshot = latestRunId === null ? null : (history.find((run) => run.id === latestRunId) ?? null)
    setLive(snapshot === null ? null : runLiveFromSnapshot(snapshot, Date.now()))
  }, [latestRunId, history])

  useRunStream(latestRunId, connect, (event) => {
    setLive((prev) => (prev === null || latestRunId === null ? prev : applyRunEvent(prev, latestRunId, event)))
  })

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const viewingLive = selectedRunId === null || selectedRunId === latestRunId
  const viewedRun: Run | null = (viewingLive ? latestRun : history.find((run) => run.id === selectedRunId)) ?? null

  const tickActive = live !== null && isRunActive(live.status)
  const now = useElapsedTick(tickActive)
  const displayState = useMemo<RunLiveState | null>(() => {
    if (viewingLive) return live
    return viewedRun === null ? null : runLiveFromSnapshot(viewedRun, now)
  }, [viewingLive, live, viewedRun, now])

  const workflow = workflowQuery.data
  const labelOf = useMemo(() => {
    const map = new Map<string, string>()
    for (const node of workflow?.graph.nodes ?? []) map.set(node.id, node.label ?? node.id)
    return (stepId: string): string => map.get(stepId) ?? stepId
  }, [workflow])

  const currentStepId = displayState?.currentStep ?? null
  const displayStatus = displayState?.status ?? viewedRun?.status

  const steps = useMemo<RunStepDisplay[]>(() => {
    if (viewedRun === null || displayState === null) return []
    const awaiting = displayState.status === 'awaiting-approval'
    return viewedRun.steps.map((step, index) => {
      const liveStep = displayState.steps[step.stepId]
      const status = liveStep?.status ?? step.status
      const output = liveStep?.output !== undefined ? liveStep.output : step.output
      let durationLabel = ''
      if (status === 'running' && liveStep?.startedAtMs != null) {
        durationLabel = formatDuration(t, Math.max(0, now - liveStep.startedAtMs))
      } else if ((status === 'completed' || status === 'failed') && liveStep?.durationMs != null) {
        durationLabel = formatDuration(t, liveStep.durationMs)
      }
      const pausedStep = awaiting && currentStepId === step.stepId
      return {
        stepId: step.stepId,
        index: index + 1,
        label: labelOf(step.stepId),
        status,
        awaitingApproval: pausedStep,
        outputLine: summarizeStepOutput(output),
        durationLabel,
        pulse: status === 'running' && !pausedStep && !reducedMotion,
      }
    })
  }, [viewedRun, displayState, labelOf, now, t, reducedMotion, currentStepId])

  const resolveApproval = (approvalId: string, decision: ApprovalOption): void => {
    if (api === null) return
    api.approvals.resolveApproval(approvalId, { decision }).catch(() => {
      toast.error(t('app.chat.approval.resolveFailed'))
    })
  }

  const approvalNodes =
    displayState !== null && displayState.approvals.length > 0 ? (
      <>
        {displayState.approvals.map((approval) => (
          <ApprovalCard
            key={approval.approvalId}
            approval={approval}
            onResolve={(decision: ApprovalOption) => {
              resolveApproval(approval.approvalId, decision)
            }}
          />
        ))}
      </>
    ) : null

  const list = useWorkflowListData(api)

  // — actions —

  const [runFormOpen, setRunFormOpen] = useState(false)
  const refreshAfterRunChange = (): void => {
    void queryClient.invalidateQueries({ queryKey: WORKFLOWS_QUERY_KEY })
    void queryClient.invalidateQueries({ queryKey: [WORKFLOW_LATEST_RUN_KEY] })
    void queryClient.invalidateQueries({ queryKey: workflowRunsKey(workflowId) })
  }
  const onStarted = (_runId: string): void => {
    // The accepted run becomes the history head after the refetch; viewing
    // live (the default) then lands on it.
    setSelectedRunId(null)
    setRunFormOpen(false)
    refreshAfterRunChange()
  }
  const closeRunForm = (): void => {
    setRunFormOpen(false)
  }
  // Running always goes through the F3.3 form (even with zero input fields —
  // the form still carries the sandbox choice); `onRun` is the explicit test
  // escape hatch. There is no empty-input direct start.
  const clickRun = (): void => {
    if (renderRunForm !== undefined) {
      setRunFormOpen(true)
      return
    }
    if (onRun !== undefined) {
      onRun()
    }
  }

  const cancelRun = (): void => {
    if (api === null || viewedRun === null) return
    api.workflows.cancelRun(viewedRun.id).catch((error: unknown) => {
      if (error instanceof ApiError && error.code === 'RUN_FINISHED_CONFLICT') {
        toast.error(t('app.workflow.run.cancelConflict'))
      } else {
        toast.error(t('app.workflow.run.cancelFailed'))
      }
    })
  }

  const [editorOpen, setEditorOpen] = useState(false)
  const [editorParseError, setEditorParseError] = useState('')
  const [editorDiagnostics, setEditorDiagnostics] = useState<WorkflowDiagnostic[]>([])
  const [saving, setSaving] = useState(false)
  const saveSource = (text: string): void => {
    if (api === null || workflow === undefined) return
    let graph: unknown
    try {
      graph = JSON.parse(text) as unknown
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setEditorParseError(t('app.workflow.run.editorParseError', { message }))
      return
    }
    setEditorParseError('')
    setSaving(true)
    // The server owns graph validation (R3); the assertion narrows the parsed
    // JSON to the passthrough type the protocol declares for the wire body.
    api.workflows
      .updateWorkflow(workflowId, { name: workflow.name, graph: graph as Workflow['graph'] })
      .then(
        (updated) => {
          setSaving(false)
          setEditorOpen(false)
          queryClient.setQueryData<WorkflowList>(WORKFLOWS_QUERY_KEY, (current) =>
            current === undefined
              ? current
              : { ...current, items: current.items.map((item) => (item.id === updated.id ? updated : item)) },
          )
          queryClient.setQueryData(['workflow', workflowId], updated)
          toast.success(t('app.workflow.run.saved'))
        },
        (error: unknown) => {
          setSaving(false)
          if (error instanceof ApiError && error.status === 422) {
            const diagnostics = workflowDiagnostics(error.details)
            setEditorDiagnostics(diagnostics.length > 0 ? diagnostics : [{ code: error.code, message: error.message }])
          } else {
            toast.error(t('app.workflow.run.saveFailed'))
          }
        },
      )
  }

  const [resumeBusyRunId, setResumeBusyRunId] = useState<string | null>(null)
  const resumeRun = (runId: string): void => {
    if (api === null || resumeBusyRunId !== null) return
    setResumeBusyRunId(runId)
    api.workflows.resumeRun(runId).then(
      (created) => {
        setResumeBusyRunId(null)
        onStarted(created.id)
      },
      () => {
        setResumeBusyRunId(null)
        toast.error(t('app.workflow.run.resumeFailed'))
      },
    )
  }

  const attemptNumber = useMemo(() => {
    if (viewedRun === null) return null
    const at = history.findIndex((run) => run.id === viewedRun.id)
    return at < 0 ? null : history.length - at
  }, [viewedRun, history])

  return (
    // Card U19 (specs/web R118): the page clips inside the shell — the list
    // bar and the panel section own their internal scrolling already.
    <PageScroll data-page="workflow-run" clip className="flex">
      <WorkflowListBar
        rows={list.workflows.map((entry) => ({ workflow: entry, latestRun: list.latestRuns.get(entry.id) }))}
        loading={list.loading}
        error={list.error !== null}
        onRetry={list.reload}
        activeId={workflowId}
        filter=""
        onSelect={(id) => {
          void navigate({ to: '/workflows/$id', params: { id } })
        }}
        onNew={() => {
          void navigate({ to: '/workflows' })
        }}
      />
      {/* R129 (E247): the panel body is the shared content column, 1024px. */}
      <ContentColumn width="wide" aria-label={t('app.workflow.panel.aria')}>
        <header className="flex items-center gap-3">
          <h1 className="text-[length:var(--fs-22)] font-semibold text-[color:var(--text)]">
            {workflow === undefined ? t('page.workflow.title', { id: workflowId }) : workflow.name}
          </h1>
          {displayStatus !== undefined ? (
            <span
              data-part="run-status-pill"
              data-status={displayStatus}
              className={`${PILL_CLASS} ${runBadgeClass(displayStatus)}`}
            >
              {t(runStatusLabelKey(displayStatus))}
            </span>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <button type="button" data-part="run-start" onClick={clickRun} className={PRIMARY_BUTTON}>
              {t('app.workflow.run.run')}
            </button>
            <button
              type="button"
              data-part="run-edit"
              onClick={() => {
                setEditorParseError('')
                setEditorDiagnostics([])
                setEditorOpen(true)
              }}
              className={SECONDARY_BUTTON}
            >
              {t('app.workflow.run.edit')}
            </button>
            {viewedRun !== null && isRunActive(displayStatus) ? (
              <button type="button" data-part="run-cancel" onClick={cancelRun} className={DANGER_BUTTON}>
                {t('app.workflow.run.cancel')}
              </button>
            ) : null}
          </div>
        </header>

        {workflowQuery.error !== null ? (
          <div
            data-part="panel-error"
            className="mt-4 rounded-[var(--r-md)] border border-[color:var(--danger)] bg-[color:var(--danger-soft)] px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)]"
          >
            {t('app.workflow.panel.loadFailed')}
            <button
              type="button"
              data-part="panel-retry"
              onClick={() => {
                void workflowQuery.refetch()
                void historyQuery.refetch()
              }}
              className="ml-2 h-6 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-12)] text-[color:var(--text)]"
            >
              {t('app.workflow.list.retry')}
            </button>
          </div>
        ) : null}

        {editorOpen && workflow !== undefined ? (
          <SourceEditor
            initialText={JSON.stringify(workflow.graph, null, 2)}
            saving={saving}
            parseError={editorParseError}
            diagnostics={editorDiagnostics}
            onSave={saveSource}
            onClose={() => {
              setEditorOpen(false)
            }}
          />
        ) : null}

        {viewedRun !== null ? (
          <div data-part="run-record">
            <div className="mt-6 flex items-center gap-2">
              <h2 className="text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
                {t('app.workflow.run.title')}
              </h2>
              <span className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
                {formatRunStartTime(t, viewedRun.startedAt)}
                {viewedRun.trigger !== undefined ? ` · ${t(TRIGGER_KEYS[viewedRun.trigger])}` : ''}
                {attemptNumber !== null ? ` · ${t('app.workflow.run.attempt', { n: attemptNumber })}` : ''}
              </span>
            </div>
            {workflow?.description !== undefined && workflow.description !== '' ? (
              <p className="mt-1 text-[length:var(--fs-13)] text-[color:var(--text-2)]">{workflow.description}</p>
            ) : null}

            <RunSteps
              steps={steps}
              currentStepId={currentStepId}
              approvalCards={currentStepId !== null ? approvalNodes : null}
            />
            {currentStepId === null ? approvalNodes : null}

            {displayState !== null && displayState.error !== null ? (
              <p data-part="run-error-line" className="mt-2 text-[length:var(--fs-13)] text-[color:var(--danger)]">
                {t('app.workflow.run.errorLabel')}：{displayState.error.code} {displayState.error.message}
              </p>
            ) : null}
          </div>
        ) : historyQuery.error === null && !historyQuery.isPending && history.length === 0 ? (
          <p data-part="run-empty" className="mt-6 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.workflow.run.empty')}
          </p>
        ) : null}

        <RunHistory
          runs={history}
          viewedRunId={viewedRun?.id ?? null}
          onSelect={(runId) => {
            setSelectedRunId(runId)
          }}
          onResume={resumeRun}
          resumeBusyRunId={resumeBusyRunId}
        />

        {workflow !== undefined && renderRunForm !== undefined && runFormOpen ? (
          <div data-part="run-form-slot">{renderRunForm({ workflow, onStarted, onClose: closeRunForm })}</div>
        ) : null}
      </ContentColumn>
    </PageScroll>
  )
}
