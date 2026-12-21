/*
 * The AI 协作 panel (ui-workflow R30 / R39〔2026-12-21 重写〕): the floating
 * 对话框 at the bottom centre of the canvas (`CopilotDock`) — the composer is
 * always there, and the conversation card expands above it. There is no
 * launcher button and no side column: the canvas keeps its full width, and
 * the box is inset from the bottom-left zoom controls and from whatever sits
 * on the canvas's right (the mini map, or an open right-hand panel).
 *
 * The panel is the user's side of a shared canvas: the AI's edits land on the
 * canvas the moment the server streams them (`onApplied`), and the box shows
 * what landed. While a turn streams, a slim 「AI 正在编辑画布」 bar sits at the
 * top of the stage. There is no proposal to accept and nothing is saved by
 * the panel: undo covers every edit and saving is the toolbar's button. The
 * conversation is text turns, persisted per workflow in local storage and
 * restored when the page reopens.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { AssistApplied, WorkflowGraph } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../../canvas/document.js'
import type { BuilderContext } from '../contracts.js'
import { clearLocalCopilotHistory, readLocalCopilotHistory, writeLocalCopilotHistory } from './localCopilotHistory.js'
import { COMPOSER_MINIMAP_RESERVE, COMPOSER_PANEL_RESERVE, CopilotDock } from './CopilotDock.js'
import { CopilotModelPicker, useCopilotModel } from './CopilotModelPicker.js'
import { useAssistTurn } from './useAssistTurn.js'

export interface CopilotPanelProps {
  readonly ctx: BuilderContext
  readonly doc: EditorDocumentData
  readonly workflowId: string
  /** The ids selected on the canvas (the 「将结合选中的 N 个节点」 line and the request). */
  readonly selectionIds: readonly string[]
  /** Lands an edit on the canvas; the committed document, or null when refused. */
  onApplied(applied: AssistApplied, base: WorkflowGraph): EditorDocumentData | null
  /** Centres the canvas on a node (the receipt's locate button). */
  focusNode(id: string): void
  /** Opens the model settings (offered when a turn fails for want of a model). */
  onOpenModelSettings?: (() => void) | undefined
  /** A floating panel is docked on the canvas's right: the box moves left of it. */
  readonly rightPanelOpen?: boolean
  /** The conversation card is open (R39); uncontrolled when omitted. */
  readonly expanded?: boolean
  onExpandedChange?(expanded: boolean): void
  /**
   * Replaces the model picker at the left of the composer (null = none); the
   * default is the real picker, which needs the router. The picked model
   * still rides every request whatever is rendered here.
   */
  readonly picker?: ReactNode | null
}

const EDITING_BAR_CLASS =
  'pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-full border border-[color:var(--border)] ' +
  'bg-[color:var(--bg)] px-3 py-1 text-[length:var(--fs-12)] text-[color:var(--text-2)] shadow-[var(--shadow-sm)]'

export default function CopilotPanel({
  ctx,
  doc,
  workflowId,
  selectionIds,
  onApplied,
  focusNode,
  onOpenModelSettings,
  rightPanelOpen = false,
  expanded: controlledExpanded,
  onExpandedChange,
  picker,
}: CopilotPanelProps): ReactNode {
  const { t } = useTranslation()
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(false)
  const [draft, setDraft] = useState('')
  const [restored] = useState(() => readLocalCopilotHistory(workflowId))
  // The model the picker chose for this workflow rides every request (R39).
  const model = useCopilotModel(ctx.api, workflowId)
  const turn = useAssistTurn({ ctx, doc, selectionIds, onApplied, initialTurns: restored, modelId: model.modelId })

  const expanded = controlledExpanded ?? uncontrolledExpanded
  const setExpanded = useCallback(
    (next: boolean): void => {
      setUncontrolledExpanded(next)
      onExpandedChange?.(next)
    },
    [onExpandedChange],
  )

  // The text turns persist once the turn settles (never mid-stream).
  useEffect(() => {
    if (turn.busy) return
    writeLocalCopilotHistory(
      workflowId,
      turn.turns.map((entry) => ({ role: entry.role, text: entry.text })),
    )
  }, [turn.turns, turn.busy, workflowId])

  const submit = useCallback(
    (message?: string): void => {
      const value = (message ?? draft).trim()
      if (value === '' || turn.busy || ctx.api === null) return
      turn.send(value)
      if (message === undefined) setDraft('')
    },
    [draft, turn, ctx.api],
  )

  const clear = useCallback((): void => {
    turn.clear()
    clearLocalCopilotHistory(workflowId)
  }, [turn, workflowId])

  return (
    <>
      {turn.busy ? (
        <div data-part="copilot-editing" role="status" className={EDITING_BAR_CLASS}>
          {t('app.workflow.builder.chat.canvasEditing')}
        </div>
      ) : null}
      <CopilotDock
        leading={picker === null ? undefined : (picker ?? <CopilotModelPicker api={ctx.api} model={model} />)}
        workflowId={workflowId}
        workflowName={doc.name}
        turns={turn.turns}
        busy={turn.busy}
        offline={ctx.api === null}
        draft={draft}
        selectedCount={selectionIds.length}
        expanded={expanded}
        rightReserve={rightPanelOpen ? COMPOSER_PANEL_RESERVE : COMPOSER_MINIMAP_RESERVE}
        onDraftChange={setDraft}
        onSubmit={submit}
        onStop={turn.stop}
        onClear={clear}
        onCollapse={() => {
          setExpanded(false)
        }}
        onExpand={() => {
          setExpanded(true)
        }}
        focusNode={focusNode}
        onOpenModelSettings={onOpenModelSettings}
      />
    </>
  )
}
