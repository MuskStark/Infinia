/*
 * The builder's copilot wiring (ui-workflow R30〔2026-12-21 重写〕): the
 * shell-side half of an AI edit. `onApplied` runs the server's graph through
 * `assistedDocument` (a three-way merge against the graph the edit started
 * from, so the user's concurrent edits survive; the result is re-checked
 * against the schema), commits the result as ONE history step
 * and returns the committed document for the turn hook to merge against. A
 * refused graph toasts and returns null — the canvas and its history stay
 * untouched. Every landed edit sets the highlight set (the cards' accent
 * ring), cleared a moment later; the set is re-armed per edit so a run of
 * quick edits keeps ringing until the last one settles.
 *
 * The hook also owns the AI 对话框's open state (R39): collapsed to its
 * composer, or expanded into the conversation card. It refits the canvas
 * after an edit that added nodes, so what the AI drew is always in view.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useToast } from '@infinia/v2-ui'

import type { AssistApplied, WorkflowGraph } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../../canvas/document.js'
import { assistedDocument } from './assistedDocument.js'

/** How long a landed edit keeps its accent ring. */
export const EDIT_HIGHLIGHT_MS = 2200

export interface BuilderCopilotOptions {
  readonly doc: EditorDocumentData
  /** The shell's `applyDoc` (one replace = one history step). */
  applyDoc(next: EditorDocumentData): void
  /** Refits the canvas onto its nodes. */
  fitView(): void
}

export interface BuilderCopilot {
  /** The nodes the last landed edit touched (the cards' accent ring). */
  readonly highlightedIds: ReadonlySet<string>
  /** Lands an edit; returns the committed document, or null when refused. */
  onApplied(applied: AssistApplied, base: WorkflowGraph): EditorDocumentData | null
  /** True while the AI 对话框 shows its conversation card (R39); false = composer only. */
  readonly expanded: boolean
  setExpanded(expanded: boolean): void
}

const NO_HIGHLIGHT: ReadonlySet<string> = new Set()

/** Stands in for the document before the workflow has loaded (the hook is created unconditionally). */
export const EMPTY_COPILOT_DOC: EditorDocumentData = { name: '', graph: { nodes: [], edges: [] } }

export function useBuilderCopilot({ doc, applyDoc, fitView }: BuilderCopilotOptions): BuilderCopilot {
  const { t } = useTranslation()
  const toast = useToast()
  const [highlightedIds, setHighlightedIds] = useState<ReadonlySet<string>>(NO_HIGHLIGHT)
  const [expanded, setExpanded] = useState(false)
  // The merge always reads the NEWEST document: two edits of one turn can
  // arrive in the same frame, and a closure over this render's `doc` would
  // merge the second onto a canvas that predates the first.
  const docRef = useRef(doc)
  docRef.current = doc
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current)
    },
    [],
  )

  const onApplied = useCallback(
    (applied: AssistApplied, base: WorkflowGraph): EditorDocumentData | null => {
      const outcome = assistedDocument(docRef.current, applied, base)
      if (!outcome.ok) {
        toast.error(t('app.workflow.builder.chat.edit.invalid'))
        return null
      }
      applyDoc(outcome.doc)
      docRef.current = outcome.doc
      setHighlightedIds(new Set(outcome.changedNodeIds))
      // A node the edit added may lie outside the viewport: refit once the
      // commit has painted.
      if (applied.receipt.addedNodes > 0) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            fitViewRef.current()
          })
        })
      }
      if (timerRef.current !== null) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        setHighlightedIds(NO_HIGHLIGHT)
      }, EDIT_HIGHLIGHT_MS)
      return outcome.doc
    },
    [applyDoc, toast, t],
  )

  const fitViewRef = useRef(fitView)
  fitViewRef.current = fitView

  return { highlightedIds, onApplied, expanded, setExpanded }
}
