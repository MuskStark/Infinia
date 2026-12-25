/*
 * The builder's document opening (card E2): creates the one `WorkflowEditor`
 * from the load answer (a position-less graph lays out once, E21/R21) and
 * offers the local draft for recovery — only when its `baseUpdatedAt` equals
 * the workflow's `updatedAt`; declining or a stale draft removes the draft.
 */
import { useEffect, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import type { Workflow } from '@infinia/v2-protocol'
import { useDialog } from '@infinia/v2-ui'

import { WorkflowEditor as EditorDocument, type EditorDocumentData } from '../canvas/document.js'
import { autoLayout, needsAutoLayout } from '../canvas/layout.js'
import { clearDraft, draftTime, readDraft } from './drafts.js'

export interface BuilderDocument {
  editor: EditorDocument | null
  /** The load answer the document (and the draft base) was created from. */
  readyWorkflow: Workflow | null
}

export function useBuilderDocument(
  workflow: Workflow | undefined,
  workflowId: string,
  bump: () => void,
  t: TFunction,
  dialog: ReturnType<typeof useDialog>,
): BuilderDocument {
  const [editor, setEditor] = useState<EditorDocument | null>(null)
  const [readyWorkflow, setReadyWorkflow] = useState<Workflow | null>(null)
  /** The workflow id the editor currently holds; a different one reopens. */
  const openedFor = useRef<string | null>(null)

  useEffect(() => {
    if (workflow === undefined || openedFor.current === workflowId) return
    openedFor.current = workflowId
    // The route reused this component for another workflow: nothing of the
    // previous one may stay (saving would write it under the new id).
    setEditor(null)
    setReadyWorkflow(null)
    const initial: EditorDocumentData = {
      name: workflow.name,
      graph: workflow.graph,
      ...(workflow.description !== undefined ? { description: workflow.description } : {}),
    }
    const instance = EditorDocument.create(initial)
    // E21/R21: a position-less graph (template/import) lays out once and shows unsaved.
    if (needsAutoLayout(workflow.graph)) {
      instance.replace(autoLayout(initial))
    }
    setEditor(instance)
    setReadyWorkflow(workflow)
    const draft = readDraft(workflowId)
    if (draft === null) return
    if (draft.baseUpdatedAt !== workflow.updatedAt) {
      clearDraft(workflowId)
      return
    }
    void dialog
      .confirm({
        title: t('app.workflow.builder.draft.recoverTitle'),
        message: t('app.workflow.builder.draft.recoverBody', { time: draftTime(draft.savedAt) }),
        confirmLabel: t('app.workflow.builder.draft.confirm'),
        cancelLabel: t('app.workflow.builder.draft.cancel'),
      })
      .then((recover) => {
        if (recover) {
          instance.replace(draft.doc)
          bump()
        } else {
          clearDraft(workflowId)
        }
      })
      .catch(() => {})
  }, [workflow, workflowId, dialog, t, bump])

  return { editor, readyWorkflow }
}
