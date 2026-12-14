/*
 * Editor action context (card W4): the seam between the xyflow node
 * components and the editor document owned by the WorkflowEditor host. Node
 * components (the inline note editor) and the canvas stage call back through
 * this context instead of prop drills; the host is the only provider.
 * Every commit lands as exactly one history step (ui-workflow R20).
 */
import { createContext, useContext } from 'react'

import type { EditorDocumentData } from '../canvas/document.js'
import type { OperationError } from '../canvas/operations.js'

import type { RefusalAction } from './refusals.js'

export interface EditorActions {
  /** Commits `next` as the new document — one history step (R20). */
  apply(next: EditorDocumentData): void
  /** Toasts the localized copy of one refusal (R17/E18). */
  refuse(code: OperationError, action: RefusalAction): void
  /** The note currently open for inline editing, or null. */
  editingNoteId: string | null
  setEditingNoteId(id: string | null): void
  /** Commits a note's text (blur of the inline textarea — one step). */
  commitNote(id: string, text: string): void
}

const EditorActionsContext = createContext<EditorActions | null>(null)

/** Provider value factory used by the host (single provider above the canvas). */
export const EditorActionsProvider = EditorActionsContext.Provider

/** The editor actions; throws a developer error outside the editor host. */
export function useEditorActions(): EditorActions {
  const actions = useContext(EditorActionsContext)
  if (actions === null) {
    throw new Error('useEditorActions must be used inside the workflow editor host')
  }
  return actions
}
