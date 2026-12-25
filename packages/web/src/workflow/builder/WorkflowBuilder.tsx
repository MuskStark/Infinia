/*
 * The workflow builder page (card E2, 2026-12-15 rebuild): loads the
 * workflow, holds the one `WorkflowEditor` document, and wires the toolbar,
 * the canvas, the floating panels (BuilderPanels), the empty state, drafts,
 * saving and the live test run. The panel state (`BuilderPanel`) keeps at
 * most one floating panel open; the run dialog rides its own flag. Every
 * document mutation lands as one history step (ui-workflow R20); the
 * keyboard shortcuts (n, ⌘Z/⌘⇧Z, Delete, ⌘D, Esc) live on the page root and
 * ignore typing fields and open dialogs.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ApiError, type Api } from '@infinia/v2-client'
import type { JsonValue, Workflow, WorkflowGraph, WorkflowGraphNode, WorkflowList } from '@infinia/v2-protocol'
import { useDialog, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { useUnsavedChanges } from '../../guard/unsavedChanges.js'
import { requireWorkflowApi, useWorkflowRunsPages, WORKFLOWS_QUERY_KEY, WORKFLOW_READ_RETRY } from '../list/useWorkflowList.js'
import type { RunStreamConnect } from '../run/runStream.js'
import { isRunActive } from '../list/runStatus.js'
import { addNode, removeNode, type NodeKind, type NodePatch } from '../canvas/operations.js'
import type { EditorDocumentData } from '../canvas/document.js'
import { CanvasStage, type CanvasControl, type CanvasSelection } from './CanvasStage.js'
import type { BuilderContext, BuilderIssue, BuilderPanel, PaletteItem } from './contracts.js'
import { BuilderPanels } from './BuilderPanels.js'
import { BuilderShell } from './BuilderShell.js'
import { BuilderLoadState, BuilderToolbar } from './BuilderToolbar.js'
import { clearDraft, writeDraft } from './drafts.js'
import { EmptyState } from './EmptyState.js'
import { patchWithImplicitEdges } from './implicitEdge.js'
import { JsonStage } from './JsonStage.js'
import { nextOrder, nextPosition, paletteItems } from './model.js'
import { refusalKey, type RefusalAction } from './refusals.js'
import { useAddNode } from './useAddNode.js'
import { useBuilderActions } from './useBuilderActions.js'
import { useBuilderDocument } from './useBuilderDocument.js'
import { useBuilderGraphStats } from './useBuilderGraphStats.js'
import { useBuilderKeyboard } from './useBuilderKeyboard.js'
import { useBuilderRun, runStatesOf } from './useBuilderRun.js'
import { useBuilderSave } from './useBuilderSave.js'
import { useBuilderValidation } from './useBuilderValidation.js'
import { useCatalog } from './useCatalog.js'
import CopilotPanel from './chat/CopilotPanel.js'
import { EMPTY_COPILOT_DOC, useBuilderCopilot } from './chat/useBuilderCopilot.js'

export interface WorkflowBuilderProps {
  workflowId: string
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
  /** Overrides the run SSE transport (tests inject a fake). */
  connect?: RunStreamConnect | undefined
}

export function WorkflowBuilder({ workflowId, api: apiProp, connect }: WorkflowBuilderProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi

  // ——— the workflow ———
  const workflowQuery = useQuery<Workflow, ApiError>({
    queryKey: ['workflow', workflowId],
    ...WORKFLOW_READ_RETRY,
    enabled: api !== null,
    queryFn: ({ signal }) => requireWorkflowApi(api).workflows.getWorkflow(workflowId, { signal }),
  })
  const workflow = workflowQuery.data

  // ——— the document: created once from the load answer; every commit bumps
  // the repaint counter (the class mutates in place) ———
  const [, setVersion] = useState(0)
  const bump = useCallback((): void => {
    setVersion((current) => current + 1)
  }, [])
  const { editor, readyWorkflow } = useBuilderDocument(workflow, workflowId, bump, t, dialog)

  const doc = editor?.data ?? null
  const dirty = editor?.dirty ?? false

  // ——— panels, selection, mode ———
  const [selection, setSelection] = useState<CanvasSelection>({ nodeIds: [], edgeIndexes: [] })
  const [panel, setPanel] = useState<BuilderPanel>('none')
  const [runDialogOpen, setRunDialogOpen] = useState(false)
  const [jsonMode, setJsonMode] = useState(false)
  const [paletteFocus, setPaletteFocus] = useState(0)
  const [saveIssues, setSaveIssues] = useState<readonly BuilderIssue[]>([])
  const controlRef = useRef<CanvasControl | null>(null)
  const selectedId = selection.nodeIds.length === 1 ? (selection.nodeIds[0] ?? null) : null

  // ——— save first: the validation probe pauses while a save is in flight ———
  const saveState = useBuilderSave({
    api,
    workflowId,
    doc,
    onIssues: (issues) => {
      setSaveIssues(issues)
    },
    onSaved: (updated, sent) => {
      if (editor === null) return
      editor.markSaved(sent)
      bump()
      // A draft of edits newer than the saved state must survive the save.
      if (!editor.dirty) clearDraft(workflowId)
      setSaveIssues([])
      queryClient.setQueryData<WorkflowList>(WORKFLOWS_QUERY_KEY, (existing) =>
        existing === undefined
          ? existing
          : { ...existing, items: existing.items.map((item) => (item.id === updated.id ? updated : item)) },
      )
      queryClient.setQueryData(['workflow', workflowId], updated)
      toast.success(t('app.workflow.run.saved'))
    },
  })
  // ——— context ———
  const catalog = useCatalog(api)
  const run = useBuilderRun(connect, api?.workflows ?? null, workflowId)
  const runStates = useMemo(() => runStatesOf(run.live), [run.live])
  const probe = useBuilderValidation(
    api,
    doc?.graph ?? { nodes: [], edges: [] },
    saveState.saving || saveIssues.length > 0,
  )
  const validation = useMemo(
    () => (saveIssues.length > 0 ? { valid: false, errors: [...saveIssues] } : probe),
    [saveIssues, probe],
  )
  const ctx = useMemo<BuilderContext>(
    () => ({ api: api ?? null, catalog, validation, runStates }),
    [api, catalog, validation, runStates],
  )
  const stats = useBuilderGraphStats(doc, catalog)
  const runActive = run.live !== null && isRunActive(run.live.status)

  const closePanel = useCallback((): void => {
    setPanel('none')
  }, [])
  const openPalette = useCallback((): void => {
    setPanel('palette')
    setPaletteFocus((current) => current + 1)
  }, [])

  // ——— document mutations (one replace = one history step, R20) ———
  const applyDoc = useCallback(
    (next: EditorDocumentData): void => {
      editor?.replace(next)
      bump()
    },
    [editor, bump],
  )
  const refuse = useCallback(
    (code: Parameters<typeof refusalKey>[0], action: RefusalAction): void => {
      toast.error(t(refusalKey(code, action)))
    },
    [toast, t],
  )

  // ——— the AI co-author (R30): every streamed edit is one history step ———
  const copilot = useBuilderCopilot({ doc: doc ?? EMPTY_COPILOT_DOC, applyDoc, fitView: () => controlRef.current?.fitView() })

  // ——— the debounced local draft ———
  useEffect(() => {
    if (editor === null || !dirty || readyWorkflow === null) return
    const timer = setTimeout(() => {
      writeDraft(workflowId, editor.data, readyWorkflow.updatedAt)
    }, 500)
    return () => {
      clearTimeout(timer)
    }
  }, [doc, dirty, editor, readyWorkflow, workflowId])

  useUnsavedChanges(`workflow-builder:${workflowId}`, dirty)

  const patchNode = useCallback(
    (id: string, patch: NodePatch): void => {
      if (doc === null) return
      applyDoc(patchWithImplicitEdges(doc, id, patch))
    },
    [doc, applyDoc],
  )
  const replaceNode = useCallback(
    (id: string, next: JsonValue): void => {
      if (doc === null) return
      const node = next as WorkflowGraphNode
      applyDoc({
        ...doc,
        graph: {
          nodes: doc.graph.nodes.map((existing) => (existing.id === id ? node : existing)),
          edges: doc.graph.edges,
        },
      })
    },
    [doc, applyDoc],
  )
  const deleteNode = useCallback(
    (id: string): void => {
      if (doc === null) return
      const result = removeNode(doc, id)
      if (result.error !== undefined) {
        refuse(result.error, 'delete')
        return
      }
      setSelection({ nodeIds: [], edgeIndexes: [] })
      applyDoc(result.doc)
    },
    [doc, refuse, applyDoc],
  )
  const focusFromInspector = useCallback((id: string): void => {
    controlRef.current?.focusNode(id)
  }, [])

  // ——— adding nodes ———
  const onAddBlocked = useCallback((): void => {
    toast.info(t('app.workflow.builder.add.blocked'))
  }, [toast, t])
  const onNodeAdded = useCallback((id: string): void => {
    setPanel('node')
    controlRef.current?.selectNode(id)
  }, [])
  const addItem = useAddNode({
    doc,
    selectedIds: selection.nodeIds,
    catalog,
    runActive,
    apply: applyDoc,
    onAdded: onNodeAdded,
    onBlocked: onAddBlocked,
  })
  const addStart = useCallback((): void => {
    if (doc === null || runActive || stats.hasStart) return
    const position = nextPosition(doc, nextOrder(doc), selectedId)
    const result = addNode(doc, 'start', position)
    if (result.error !== undefined) return
    applyDoc(result.doc)
    setPanel('start')
  }, [doc, runActive, stats.hasStart, selectedId, applyDoc])

  // ——— canvas callbacks ———
  const onSelectionChange = useCallback((next: CanvasSelection): void => {
    setSelection(next)
  }, [])
  const onNodeOpen = useCallback((id: string, kind: NodeKind): void => {
    controlRef.current?.selectNode(id)
    setPanel(kind === 'start' ? 'start' : 'node')
  }, [])
  const onPaneClick = useCallback((): void => {
    setSelection({ nodeIds: [], edgeIndexes: [] })
    setPanel((current) => (current === 'node' || current === 'start' ? 'none' : current))
    // The empty canvas was clicked: the AI conversation folds back to its composer (R39).
    copilot.setExpanded(false)
  }, [copilot.setExpanded])
  const onDropItem = useCallback(
    (addable: Parameters<typeof addItem>[0], position: { x: number; y: number }): void => {
      addItem(addable, position)
    },
    [addItem],
  )
  const onCanvasReady = useCallback((control: CanvasControl): void => {
    controlRef.current = control
  }, [])

  // ——— commands (test run, run wiring, delete workflow) ———
  const actions = useBuilderActions({
    api,
    workflow: readyWorkflow,
    workflowId,
    missingIds: stats.missingIds,
    liveRunId: run.liveRunId,
    focusNode: (id) => {
      controlRef.current?.focusNode(id)
    },
    openNodePanel: () => {
      setPanel('node')
    },
    openRunsPanel: () => {
      setPanel('runs')
    },
    openRunDialog: () => {
      setRunDialogOpen(true)
    },
    closeRunDialog: () => {
      setRunDialogOpen(false)
    },
    startWatch: run.start,
    applyWatchedRun: run.watch,
  })
  // Card E2 §12: the Runs panel's history rides the shared cursor pages.
  const runsPages = useWorkflowRunsPages(api, workflowId)

  // ——— keyboard (R17/R20): typing fields and open dialogs never trigger ———
  const onKeyDown = useBuilderKeyboard({
    editor,
    doc,
    selection,
    applyDoc,
    refuse,
    bump,
    setSelection,
    openPalette,
    closePanel,
  })

  // A workflow that no longer exists (404) is not an error to stare at: the
  // entry reopens the newest canvas, or the list when none is left (R40).
  const missing = workflowQuery.error?.status === 404
  const back = useCallback((): void => {
    void navigate({ to: '/workflows' })
  }, [navigate])
  useEffect(() => {
    if (missing) void navigate({ to: '/flow', replace: true })
  }, [missing, navigate])
  if (workflowQuery.error !== null && !missing) {
    return (
      <BuilderLoadState
        workflowId={workflowId}
        onBack={back}
        message={t('app.workflow.panel.loadFailed')}
        onRetry={() => {
          void workflowQuery.refetch()
        }}
      />
    )
  }

  if (editor === null || doc === null || readyWorkflow === null) {
    return <BuilderLoadState workflowId={workflowId} onBack={back} message={t('app.workflow.list.loading')} />
  }

  return (
    <BuilderShell
      workflowId={workflowId}
      toolbar={
        <BuilderToolbar
              name={doc.name}
              nodeCount={stats.nodeCount}
              dirty={dirty}
              saving={saveState.saving}
              panel={panel}
              runActive={runActive}
              canTestRun={stats.hasExecutable}
              onBack={back}
              onToggleRuns={() => {
                setPanel((current) => (current === 'runs' ? 'none' : 'runs'))
              }}
              onOpenSettings={() => {
                setPanel('settings')
              }}
              onSave={saveState.save}
              onTestRun={actions.onTestRun}
            onCancelRun={actions.cancelRun}
        />
      }
    >
      <div
        onKeyDown={onKeyDown}
        className="absolute inset-0 flex flex-col outline-none"
        aria-label={t('app.workflow.builder.aria')}
      >
        <div className="relative min-h-0 min-w-0 flex-1">
          {jsonMode ? (
            <JsonStage
              doc={doc}
              onApply={(graph: WorkflowGraph) => {
                applyDoc({ ...doc, graph })
                setJsonMode(false)
              }}
              onCancel={() => {
                setJsonMode(false)
              }}
            />
          ) : (
            <CanvasStage
              doc={doc}
              validationErrors={validation.errors}
              catalog={catalog}
              runStates={runStates}
              highlightedIds={copilot.highlightedIds}
              canUndo={editor.canUndo}
              canRedo={editor.canRedo}
              needInput={stats.missingIds.length}
              parallelRoots={stats.parallelRoots}
              onSelectionChange={onSelectionChange}
              onNodeOpen={onNodeOpen}
              onPaneClick={onPaneClick}
              onCommit={applyDoc}
              refuse={refuse}
              onDropItem={onDropItem}
              onOpenPalette={openPalette}
              onAddNote={() => {
                addItem('note')
              }}
              onUndo={() => {
                editor.undo()
                bump()
              }}
              onRedo={() => {
                editor.redo()
                bump()
              }}
              onReady={onCanvasReady}
            />
          )}
          {(stats.startOnly || !stats.hasStart) && !jsonMode ? (
            <EmptyState
              hasStart={stats.hasStart}
              onAddNode={openPalette}
              onAddStart={addStart}
              onOpenTemplates={() => {
                void navigate({ to: '/workflows' })
              }}
            />
          ) : null}
          <BuilderPanels
            panel={panel}
            closePanel={closePanel}
            openPalette={openPalette}
            paletteFocus={paletteFocus}
            paletteItems={paletteItems(catalog)}
            startExists={stats.hasStart}
            onAddItem={(item: PaletteItem) => {
              addItem(item.add)
            }}
            onAddStart={addStart}
            ctx={ctx}
            doc={doc}
            workflow={readyWorkflow}
            selectedId={selectedId}
            dirty={dirty}
            saving={saveState.saving}
            patchNode={patchNode}
            replaceNode={replaceNode}
            deleteNode={deleteNode}
            focusNode={focusFromInspector}
            applyDoc={applyDoc}
            onSave={saveState.save}
            onDeleteWorkflow={actions.deleteWorkflow}
            onEditJson={() => {
              setJsonMode(true)
            }}
            live={run.live}
            liveRunId={run.liveRunId}
            canCancel={runActive}
            history={runsPages.runs}
            historyLoading={runsPages.loading}
            hasMoreHistory={runsPages.nextCursor !== null}
            onStartRun={() => {
              setRunDialogOpen(true)
            }}
            onCancelRun={actions.cancelById}
            onResume={actions.resumeRun}
            onWatch={actions.watchRun}
            onLoadMoreHistory={runsPages.loadMore}
            onOpenTriggers={() => {
              void navigate({ to: '/workflows/$id', params: { id: workflowId } })
            }}
            runDialogOpen={runDialogOpen}
            onStarted={actions.onStarted}
            closeRunDialog={() => {
              setRunDialogOpen(false)
            }}
            saveIssues={saveIssues}
            onDismissSaveIssues={() => {
              setSaveIssues([])
            }}
          />
          <CopilotPanel
            ctx={ctx}
            doc={doc}
            workflowId={workflowId}
            selectionIds={selection.nodeIds}
            onApplied={copilot.onApplied}
            focusNode={focusFromInspector}
            onOpenModelSettings={() => void navigate({ to: '/settings/$section', params: { section: 'providers' } })}
            expanded={copilot.expanded}
            onExpandedChange={copilot.setExpanded}
            rightPanelOpen={panel === 'runs' || panel === 'node' || panel === 'start' || panel === 'settings'}
          />
        </div>
      </div>
    </BuilderShell>
  )
}
