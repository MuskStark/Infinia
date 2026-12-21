/*
 * The builder's command wiring (card E2): the test-run gate (a missing-input
 * node is selected and its settings open instead of the dialog), the toolbar
 * cancel, the runs panel's watch / resume / cancel, and the settings
 * drawer's delete-workflow confirm. Api-touching callbacks live here so the
 * page stays declarative.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ApiError, type Api } from '@infinia/v2-client'
import type { Run, Workflow } from '@infinia/v2-protocol'
import { useDialog, useToast } from '@infinia/v2-ui'

import { workflowRunsKey, WORKFLOWS_QUERY_KEY } from '../list/useWorkflowList.js'

export interface BuilderActionsOptions {
  api: Api | null
  workflow: Workflow | null
  workflowId: string
  /** Ids of the nodes with missing required inputs (the gate order). */
  missingIds: readonly string[]
  /** The watched run id, null before the first run of this session. */
  liveRunId: string | null
  focusNode(id: string): void
  openNodePanel(): void
  openRunsPanel(): void
  openRunDialog(): void
  closeRunDialog(): void
  /** Watches a fresh run (the run dialog accepted one). */
  startWatch(runId: string): void
  /** Folds a run snapshot into the watched state. */
  applyWatchedRun(run: Run): void
}

export interface BuilderActions {
  /** The toolbar's Test run: gate on missing inputs, else open the dialog. */
  onTestRun(): void
  /** The toolbar's Cancel while a run streams. */
  cancelRun(): void
  /** The run dialog accepted a run. */
  onStarted(runId: string): void
  /** The runs panel resumes a failed run. */
  resumeRun(runId: string): void
  /** The runs panel watches a history entry. */
  watchRun(runId: string): void
  /** The runs panel's per-row cancel. */
  cancelById(runId: string): void
  /** The settings drawer's delete (confirm → DELETE → the list page). */
  deleteWorkflow(): void
}

export function useBuilderActions(options: BuilderActionsOptions): BuilderActions {
  const { api, workflow, workflowId, missingIds, liveRunId } = options
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const onTestRun = useCallback((): void => {
    if (missingIds.length > 0) {
      const first = missingIds[0]
      if (first !== undefined) {
        options.focusNode(first)
        options.openNodePanel()
      }
      toast.error(t('app.workflow.builder.testRun.blocked', { n: missingIds.length }))
      return
    }
    options.openRunDialog()
  }, [missingIds, options, toast, t])

  const onStarted = useCallback(
    (runId: string): void => {
      options.startWatch(runId)
      options.closeRunDialog()
      options.openRunsPanel()
      void queryClient.invalidateQueries({ queryKey: workflowRunsKey(workflowId) })
    },
    [options, queryClient, workflowId],
  )

  const cancelRun = useCallback((): void => {
    if (api === null || liveRunId === null) return
    api.workflows.cancelRun(liveRunId).catch((error: unknown) => {
      if (error instanceof ApiError && error.code === 'RUN_FINISHED_CONFLICT') {
        toast.error(t('app.workflow.run.cancelConflict'))
      } else {
        toast.error(t('app.workflow.run.cancelFailed'))
      }
    })
  }, [api, liveRunId, toast, t])

  const cancelById = useCallback(
    (runId: string): void => {
      if (api === null) return
      api.workflows.cancelRun(runId).catch(() => {
        toast.error(t('app.workflow.run.cancelFailed'))
      })
    },
    [api, toast, t],
  )

  const watchRun = useCallback(
    (runId: string): void => {
      if (api === null) return
      api.workflows
        .getRun(runId)
        .then((watched) => {
          options.applyWatchedRun(watched)
        })
        .catch(() => {
          toast.error(t('app.workflow.builder.watchFailed'))
        })
    },
    [api, options, toast, t],
  )

  const resumeRun = useCallback(
    (runId: string): void => {
      if (api === null) return
      api.workflows
        .resumeRun(runId)
        .then((created) => {
          onStarted(created.id)
        })
        .catch(() => {
          toast.error(t('app.workflow.run.resumeFailed'))
        })
    },
    [api, onStarted, toast, t],
  )

  const deleteWorkflow = useCallback((): void => {
    if (api === null || workflow === null) return
    void dialog
      .confirm({
        title: t('app.workflow.builder.delete.title'),
        message: t('app.workflow.builder.delete.body', { name: workflow.name }),
        confirmLabel: t('app.workflow.builder.delete.confirm'),
        cancelLabel: t('app.common.close'),
      })
      .then((confirmed) => {
        if (!confirmed) return
        api.workflows
          .deleteWorkflow(workflow.id)
          .then(() => {
            void queryClient.invalidateQueries({ queryKey: WORKFLOWS_QUERY_KEY })
            void navigate({ to: '/workflows' })
          })
          .catch(() => {
            toast.error(t('app.workflow.builder.delete.failed'))
          })
      })
  }, [api, workflow, dialog, t, queryClient, navigate, toast])

  return { onTestRun, cancelRun, onStarted, resumeRun, watchRun, cancelById, deleteWorkflow }
}
