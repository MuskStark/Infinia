/*
 * The builder's keyboard shortcuts (card E2, ui-workflow R17/R20): ⌘/Ctrl+Z
 * undo, ⌘/Ctrl+Shift+Z redo, ⌘/Ctrl+D duplicate, Delete/Backspace removes
 * the selection (selected edges first, then the nodes with their edges), `n`
 * opens the palette, Esc closes the open panel. Ignored while a dialog is
 * open or focus is in an input.
 */
import type { KeyboardEvent } from 'react'
import { useCallback } from 'react'

import { WorkflowEditor as EditorDocument, type EditorDocumentData } from '../canvas/document.js'
import { duplicateSelection, removeEdge, removeSelection, type OperationError } from '../canvas/operations.js'
import type { CanvasSelection } from './CanvasStage.js'
import type { RefusalAction } from './refusals.js'

export interface BuilderKeyboardDeps {
  editor: EditorDocument | null
  doc: EditorDocumentData | null
  selection: CanvasSelection
  applyDoc(next: EditorDocumentData): void
  refuse(code: OperationError, action: RefusalAction): void
  bump(): void
  setSelection(next: CanvasSelection): void
  openPalette(): void
  closePanel(): void
}

/** The keydown handler for the builder root. */
export function useBuilderKeyboard(deps: BuilderKeyboardDeps): (event: KeyboardEvent<HTMLDivElement>) => void {
  return useCallback(
    (event) => {
      const target = event.target
      const inText =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (document.querySelector('[role="dialog"]') !== null) return
      const mod = event.metaKey || event.ctrlKey
      const { editor, doc, selection } = deps
      if (editor === null) return
      if (mod && !inText && (event.key === 'z' || event.key === 'Z')) {
        event.preventDefault()
        if (event.shiftKey) editor.redo()
        else editor.undo()
        deps.bump()
        return
      }
      if (mod && !inText && (event.key === 'd' || event.key === 'D')) {
        event.preventDefault()
        if (doc === null) return
        const result = duplicateSelection(doc, selection.nodeIds)
        if (result.error !== undefined) {
          deps.refuse(result.error, 'duplicate')
          return
        }
        deps.applyDoc(result.doc)
        return
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !inText) {
        if (doc === null) return
        if (selection.edgeIndexes.length > 0) {
          let next = doc
          // Descending so the earlier indexes stay valid while removing.
          for (const index of [...selection.edgeIndexes].sort((a, b) => b - a)) {
            next = removeEdge(next, index).doc
          }
          deps.applyDoc(next)
          deps.setSelection({ nodeIds: selection.nodeIds, edgeIndexes: [] })
          return
        }
        if (selection.nodeIds.length > 0) {
          const result = removeSelection(doc, selection.nodeIds)
          if (result.error !== undefined) {
            deps.refuse(result.error, 'delete')
            return
          }
          deps.applyDoc(result.doc)
          deps.setSelection({ nodeIds: [], edgeIndexes: [] })
        }
        return
      }
      if (event.key === 'n' && !inText && !mod) {
        event.preventDefault()
        deps.openPalette()
        return
      }
      if (event.key === 'Escape' && !inText) {
        deps.closePanel()
      }
    },
    [deps],
  )
}
