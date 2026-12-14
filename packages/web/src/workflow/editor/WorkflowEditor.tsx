/*
 * The canvas editor mode (card W4, ui-workflow R15–R22): fills the content
 * area beside the secondary list bar — a toolbar (添加 menu, 撤销, 重做,
 * 自动排列, validation badge, 画布⇄JSON switch, 保存, 放弃) over two panes,
 * the canvas and the 320px inspector. The document is the W3 `WorkflowEditor`
 * class held in a ref; both views read and write the same one, and every
 * mutation lands as one history step (R20). Unsaved work guards leaving:
 * 放弃 and 退出编辑 confirm (E22), route leave and window close ride the
 * shared NavigationGuard through the unsaved-changes registry.
 *
 * 保存 walks the existing `PUT /workflows/:id` ({name, graph, description?};
 * R3 — a parse failure in JSON mode stays inline, a 422 lists
 * details.errors[] without closing).
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, type Api } from '@infinia/v2-client'
import type { Workflow, WorkflowGraph, WorkflowList } from '@infinia/v2-protocol'
import { useDialog, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { useUnsavedChanges } from '../../guard/unsavedChanges.js'
import { WorkflowEditor as EditorDocument, type EditorDocumentData } from '../canvas/document.js'
import { autoLayout, needsAutoLayout } from '../canvas/layout.js'
import {
  addNode,
  duplicateSelection,
  moveNode,
  removeEdge,
  removeSelection,
  updateNode,
  type NodeKind,
} from '../canvas/operations.js'
import { workflowDiagnostics, type WorkflowDiagnostic } from '../list/runStatus.js'
import { WORKFLOWS_QUERY_KEY } from '../list/useWorkflowList.js'
import { CanvasStage, type CanvasControl } from './CanvasStage.js'
import { EditorActionsProvider, type EditorActions } from './editorActions.js'
import { Inspector } from './Inspector.js'
import { JsonView } from './JsonView.js'
import { placeNewNodes } from './placement.js'
import { refusalKey, type RefusalAction } from './refusals.js'
import { useToolCatalog } from './useToolCatalog.js'
import { useWorkflowValidation } from './useWorkflowValidation.js'

export interface WorkflowEditorProps {
  workflow: Workflow
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
  /** Leaves the edit mode (the run panel returns). */
  onExit(): void
  /**
   * The canvas stage's imperative control (connect runs the exact pipeline a
   * handle drop runs). The host keeps it for future programmatic editing and
   * hands a copy to the caller; the editor tests drive refusals through it.
   */
  onCanvasReady?: (control: CanvasControl) => void
}

const TOOLBAR_BUTTON_CLASS =
  'inline-flex h-8 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors ' +
  'hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

const MENU_ITEM_CLASS =
  'block w-full cursor-pointer rounded-[var(--r-sm)] px-2.5 py-1.5 text-left text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]'

const BADGE_OK_CLASS =
  'inline-flex h-8 items-center rounded-full bg-[color:var(--bg-muted)] px-2.5 text-[length:var(--fs-12)] text-[color:var(--text-2)]'

const BADGE_DANGER_CLASS =
  'inline-flex h-8 items-center rounded-full bg-[color:var(--danger-soft)] px-2.5 text-[length:var(--fs-12)] text-[color:var(--danger)]'

const PANES_CLASS =
  'mt-3 flex min-h-0 flex-1 flex-col gap-0'

type Mode = 'canvas' | 'json'

const serialize = (graph: WorkflowGraph): string => JSON.stringify(graph, null, 2)

export function WorkflowEditor({ workflow, api: apiProp, onExit, onCanvasReady }: WorkflowEditorProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const queryClient = useQueryClient()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi

  // The document instance lives across renders (lazy state, created once);
  // every commit bumps the repaint counter (the document mutates inside the
  // class, so a render must be forced).
  const [editor] = useState<EditorDocument>(() => {
    const initial: EditorDocumentData = {
      name: workflow.name,
      graph: workflow.graph,
      // exactOptionalPropertyTypes: an absent description stays absent.
      ...(workflow.description !== undefined ? { description: workflow.description } : {}),
    }
    const instance = EditorDocument.create(initial)
    // E21/R21: a graph without any positions (template/import) lays out once
    // and shows unsaved; a positioned graph displays as-is.
    if (needsAutoLayout(workflow.graph)) {
      instance.replace(autoLayout(initial))
    }
    return instance
  })
  const [, setVersion] = useState(0)
  const bump = (): void => {
    setVersion((current) => current + 1)
  }

  const doc = editor.data
  const dirty = editor.dirty
  const catalog = useToolCatalog(api)
  // JSON side state: the draft text only commits on submission (R20).
  const [mode, setMode] = useState<Mode>('canvas')
  const [jsonText, setJsonText] = useState(() => serialize(workflow.graph))
  const [parseError, setParseError] = useState('')
  const [diagnostics, setDiagnostics] = useState<WorkflowDiagnostic[]>([])
  const [saving, setSaving] = useState(false)
  const [selection, setSelection] = useState<{ nodeIds: string[]; edgeIndexes: number[] }>({ nodeIds: [], edgeIndexes: [] })
  const [focusRequest, setFocusRequest] = useState<{ id: string; seq: number } | null>(null)
  const focusSeq = useRef(0)
  const [addOpen, setAddOpen] = useState(false)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)

  // The live validation probe pauses while a save is in flight (R19: 保存仍
  // 以 PUT 为准; the save's own diagnostics stay authoritative).
  const validation = useWorkflowValidation(api, doc.graph, saving)
  const jsonDirty = mode === 'json' && jsonText !== serialize(doc.graph)
  useUnsavedChanges(`workflow-editor:${workflow.id}`, dirty || jsonDirty)

  const apply = (next: EditorDocumentData): void => {
    editor.replace(next)
    bump()
  }

  const refuse = (code: Parameters<EditorActions['refuse']>[0], action: RefusalAction): void => {
    toast.error(t(refusalKey(code, action)))
  }

  const actions: EditorActions = {
    apply,
    refuse,
    editingNoteId,
    setEditingNoteId,
    commitNote: (id, text) => {
      apply(updateNode(editor.data, id, { text }).doc)
    },
  }

  // ——— toolbar operations ———

  const addOfType = (type: NodeKind): void => {
    setAddOpen(false)
    const current = editor.data
    const withNew = addNode(current, type, { x: 0, y: 0 })
    const newIds = withNew.doc.graph.nodes
      .filter((node) => !current.graph.nodes.some((existing) => existing.id === node.id))
      .map((node) => node.id)
    // R16: 新建节点的初始位置由自动排列给出 — laid out on a stripped
    // projection so no existing node moves.
    apply(placeNewNodes(withNew.doc, newIds))
  }

  const autoArrange = (): void => {
    apply(autoLayout(editor.data))
  }

  const confirmDiscard = async (): Promise<boolean> => {
    if (!editor.dirty && !jsonDirty) return true
    return dialog.confirm({
      title: t('app.workflow.editor.discard.title'),
      message: t('app.workflow.editor.discard.body'),
      confirmLabel: t('app.workflow.editor.discard.confirm'),
      cancelLabel: t('app.workflow.editor.discard.cancel'),
    })
  }

  const discard = async (): Promise<void> => {
    if (!(await confirmDiscard())) return
    editor.reset()
    setJsonText(serialize(editor.data.graph))
    setParseError('')
    setDiagnostics([])
    setSelection({ nodeIds: [], edgeIndexes: [] })
    bump()
  }

  const exit = async (): Promise<void> => {
    if (!(await confirmDiscard())) return
    onExit()
  }

  const switchMode = (next: Mode): void => {
    if (next === mode) return
    if (next === 'json') {
      setJsonText(serialize(editor.data.graph))
      setParseError('')
      setDiagnostics([])
      setMode('json')
      return
    }
    // json → canvas commits the draft first (R15: 切换不丢改动); a parse
    // failure keeps the JSON view with the inline error.
    try {
      const graph = JSON.parse(jsonText) as WorkflowGraph
      const current = editor.data
      if (JSON.stringify(graph) !== JSON.stringify(current.graph)) {
        apply({ ...current, graph })
      }
      setParseError('')
      setDiagnostics([])
      setMode('canvas')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setParseError(t('app.workflow.run.editorParseError', { message }))
    }
  }

  const save = (): void => {
    if (api === null || saving) return
    const current = editor.data
    let graph = current.graph
    if (mode === 'json') {
      try {
        graph = JSON.parse(jsonText) as WorkflowGraph
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setParseError(t('app.workflow.run.editorParseError', { message }))
        return
      }
      setParseError('')
      if (JSON.stringify(graph) !== JSON.stringify(current.graph)) {
        apply({ ...current, graph }) // 一次 JSON 视图的提交 = 一步 (R20)
      }
    }
    setSaving(true)
    api.workflows
      // exactOptionalPropertyTypes: an absent description stays absent (the PUT then clears it).
      .updateWorkflow(workflow.id, {
        name: current.name,
        graph,
        ...(current.description !== undefined ? { description: current.description } : {}),
      })
      .then(
        (updated) => {
          setSaving(false)
          editor.markSaved() // R20: 保存清空历史并固定快照
          bump()
          setJsonText(serialize(editor.data.graph))
          setDiagnostics([])
          queryClient.setQueryData<WorkflowList>(WORKFLOWS_QUERY_KEY, (list) =>
            list === undefined
              ? list
              : { ...list, items: list.items.map((item) => (item.id === updated.id ? updated : item)) },
          )
          queryClient.setQueryData(['workflow', workflow.id], updated)
          toast.success(t('app.workflow.run.saved'))
        },
        (error: unknown) => {
          setSaving(false)
          if (error instanceof ApiError && error.status === 422) {
            const items = workflowDiagnostics(error.details)
            const list = items.length > 0 ? items : [{ code: error.code, message: error.message }]
            setDiagnostics(list)
            if (mode === 'canvas') {
              toast.error(`${list[0]?.code ?? ''} ${list[0]?.message ?? ''}`.trim())
            }
          } else {
            toast.error(t('app.workflow.run.saveFailed'))
          }
        },
      )
  }

  // ——— keyboard (R17/R20): shortcuts live on the editor root so the canvas
  // and the inspector share them; typing fields never trigger Delete. ———
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target
    const inText =
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    const mod = event.metaKey || event.ctrlKey
    if (mod && !inText && (event.key === 'z' || event.key === 'Z')) {
      event.preventDefault()
      if (event.shiftKey) editor.redo()
      else editor.undo()
      bump()
      return
    }
    if (mod && (event.key === 'd' || event.key === 'D')) {
      event.preventDefault()
      const result = duplicateSelection(editor.data, selection.nodeIds)
      if (result.error !== undefined) {
        refuse(result.error, 'duplicate')
        return
      }
      apply(result.doc)
      return
    }
    if (event.key === 'Delete' && !inText) {
      const current = editor.data
      if (selection.edgeIndexes.length > 0) {
        let next = current
        // Descending so the earlier indexes stay valid while splicing.
        for (const index of [...selection.edgeIndexes].sort((a, b) => b - a)) {
          next = removeEdge(next, index).doc
        }
        apply(next)
        return
      }
      if (selection.nodeIds.length > 0) {
        const result = removeSelection(current, selection.nodeIds)
        if (result.error !== undefined) {
          refuse(result.error, 'delete')
          return
        }
        apply(result.doc)
        setSelection({ nodeIds: [], edgeIndexes: [] })
      }
    }
  }

  const focusNode = (id: string): void => {
    focusSeq.current += 1
    setFocusRequest({ id, seq: focusSeq.current })
    setSelection({ nodeIds: [id], edgeIndexes: [] })
  }

  const badge =
    validation.errors.length === 0 ? (
      <span data-part="editor-badge" data-problems="0" className={BADGE_OK_CLASS}>
        {t('app.workflow.editor.badge.ok')}
      </span>
    ) : (
      <span data-part="editor-badge" data-problems={validation.errors.length} className={BADGE_DANGER_CLASS}>
        {t('app.workflow.editor.badge.problems', { n: validation.errors.length })}
      </span>
    )

  return (
    <EditorActionsProvider value={actions}>
      <div
        data-part="workflow-editor"
        aria-label={t('app.workflow.editor.aria')}
        onKeyDown={onKeyDown}
        className="flex min-h-0 flex-col outline-none"
        style={{ height: 'max(480px, calc(100dvh - 220px))' }}
      >
        <div className="flex flex-wrap items-center gap-2" data-part="editor-toolbar">
          <div className="relative">
            <button
              type="button"
              data-part="editor-add"
              onClick={() => {
                setAddOpen((current) => !current)
              }}
              className={TOOLBAR_BUTTON_CLASS}
            >
              {t('app.workflow.editor.add')} ▾
            </button>
            {addOpen ? (
              <div data-part="editor-add-menu" role="menu" className="absolute z-20 mt-1 w-36 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] p-1 shadow-[var(--shadow-md)]">
                <button type="button" role="menuitem" data-part="editor-add-tool" onClick={() => addOfType('tool')} className={MENU_ITEM_CLASS}>
                  {t('app.workflow.editor.add.tool')}
                </button>
                <button type="button" role="menuitem" data-part="editor-add-condition" onClick={() => addOfType('condition')} className={MENU_ITEM_CLASS}>
                  {t('app.workflow.editor.add.condition')}
                </button>
                <button type="button" role="menuitem" data-part="editor-add-note" onClick={() => addOfType('note')} className={MENU_ITEM_CLASS}>
                  {t('app.workflow.editor.add.note')}
                </button>
              </div>
            ) : null}
          </div>
          <button type="button" data-part="editor-undo" disabled={!editor.canUndo} onClick={() => { editor.undo(); bump() }} className={TOOLBAR_BUTTON_CLASS}>
            {t('app.workflow.editor.undo')}
          </button>
          <button type="button" data-part="editor-redo" disabled={!editor.canRedo} onClick={() => { editor.redo(); bump() }} className={TOOLBAR_BUTTON_CLASS}>
            {t('app.workflow.editor.redo')}
          </button>
          <button type="button" data-part="editor-autolayout" onClick={autoArrange} className={TOOLBAR_BUTTON_CLASS}>
            {t('app.workflow.editor.autoLayout')}
          </button>
          {badge}
          <div className="ml-auto flex items-center gap-2">
            <div role="radiogroup" aria-label={t('app.workflow.editor.mode.canvas')} className="flex gap-1">
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'canvas'}
                data-part="editor-mode-canvas"
                onClick={() => switchMode('canvas')}
                className={TOOLBAR_BUTTON_CLASS + (mode === 'canvas' ? ' bg-[color:var(--bg-muted)] font-medium' : '')}
              >
                {t('app.workflow.editor.mode.canvas')}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'json'}
                data-part="editor-mode-json"
                onClick={() => switchMode('json')}
                className={TOOLBAR_BUTTON_CLASS + (mode === 'json' ? ' bg-[color:var(--bg-muted)] font-medium' : '')}
              >
                {t('app.workflow.editor.mode.json')}
              </button>
            </div>
            <button
              type="button"
              data-part="editor-save"
              disabled={!dirty && !jsonDirty}
              onClick={save}
              className={TOOLBAR_BUTTON_CLASS + ' border-[color:var(--accent)] bg-[color:var(--accent)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95'}
            >
              {t('app.workflow.editor.save')}
            </button>
            <button type="button" data-part="editor-discard" onClick={() => void discard()} className={TOOLBAR_BUTTON_CLASS}>
              {t('app.workflow.editor.discard')}
            </button>
            <button type="button" data-part="editor-exit" onClick={() => void exit()} className={TOOLBAR_BUTTON_CLASS}>
              {t('app.workflow.editor.exit')}
            </button>
          </div>
        </div>

        <div className={PANES_CLASS}>
          {mode === 'canvas' ? (
            <div className="flex min-h-0 flex-1 flex-row">
              <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-[var(--r-md)] border border-[color:var(--border)]">
                <CanvasStage
                  doc={doc}
                  validationErrors={validation.errors}
                  focusRequest={focusRequest}
                  onSelectionChange={setSelection}
                  onCommit={apply}
                  onReady={(control) => {
                    onCanvasReady?.(control)
                  }}
                />
              </div>
              <Inspector
                doc={doc}
                validation={validation}
                selectedIds={selection.nodeIds}
                catalog={catalog}
                onFocusNode={focusNode}
                onNodePatch={(id, patch) => {
                  apply(updateNode(editor.data, id, patch).doc)
                }}
                onApplyDoc={apply}
              />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-row">
              <JsonView value={jsonText} onChange={setJsonText} parseError={parseError} diagnostics={diagnostics} />
              <Inspector
                doc={doc}
                validation={validation}
                selectedIds={selection.nodeIds}
                catalog={catalog}
                onFocusNode={focusNode}
                onNodePatch={(id, patch) => {
                  apply(updateNode(editor.data, id, patch).doc)
                }}
                onApplyDoc={apply}
              />
            </div>
          )}
        </div>
      </div>
    </EditorActionsProvider>
  )
}
