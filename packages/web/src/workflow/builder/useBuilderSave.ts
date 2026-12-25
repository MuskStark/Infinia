/*
 * Saving the builder document (card E2): `PUT /workflows/:id` with
 * `{name, graph, description?}`. On 200 the document is marked saved (the
 * history stacks clear) and the draft is dropped; on 422 the diagnostics
 * list becomes the red stage alert and marks the offending nodes through
 * `ctx.validation` (the shell holds them until dismissed). Other failures
 * toast the generic copy.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, type Api } from '@infinia/v2-client'
import type { Workflow } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import type { EditorDocumentData } from '../canvas/document.js'
import type { BuilderIssue } from './contracts.js'

export interface BuilderSave {
  saving: boolean
  save(): void
}

/** The `details.errors[]` of a 422, with each entry's optional `nodeId`. */
function issueListOf(details: unknown): BuilderIssue[] {
  if (typeof details !== 'object' || details === null || !Array.isArray((details as Record<string, unknown>).errors)) {
    return []
  }
  const items: BuilderIssue[] = []
  for (const raw of (details as Record<string, unknown>).errors as unknown[]) {
    if (typeof raw !== 'object' || raw === null) continue
    const entry = raw as Record<string, unknown>
    if (typeof entry.code !== 'string') continue
    items.push({
      code: entry.code,
      message: typeof entry.message === 'string' ? entry.message : '',
      ...(typeof entry.nodeId === 'string' && entry.nodeId !== '' ? { nodeId: entry.nodeId } : {}),
    })
  }
  return items
}

export interface BuilderSaveOptions {
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
  workflowId: string
  /** Null while the workflow still loads; save is a no-op then. */
  doc: EditorDocumentData | null
  /** Applied on 200 (mark saved, clear the draft, refresh caches). */
  onSaved(updated: Workflow, sent: EditorDocumentData): void
  /** Applied on 422 (the stage alert + the offending-node marks). */
  onIssues(issues: BuilderIssue[]): void
}

export function useBuilderSave(options: BuilderSaveOptions): BuilderSave {
  const { workflowId, doc, onSaved, onIssues } = options
  const { t } = useTranslation()
  const toast = useToast()
  const contextApi = useOptionalApi()
  const api = options.api ?? contextApi
  const [saving, setSaving] = useState(false)

  const save = (): void => {
    if (api === null || saving || doc === null) return
    setSaving(true)
    // The state that leaves now; edits made until the answer arrives are newer.
    const sent: EditorDocumentData = { name: doc.name, graph: doc.graph, ...(doc.description !== undefined ? { description: doc.description } : {}) }
    api.workflows
      .updateWorkflow(workflowId, {
        name: doc.name,
        graph: doc.graph,
        // exactOptionalPropertyTypes: an absent description stays absent (the PUT then clears it).
        ...(doc.description !== undefined ? { description: doc.description } : {}),
      })
      .then(
        (updated) => {
          setSaving(false)
          onSaved(updated, sent)
        },
        (error: unknown) => {
          setSaving(false)
          if (error instanceof ApiError && error.status === 422) {
            const issues = issueListOf(error.details)
            onIssues(issues.length > 0 ? issues : [{ code: error.code, message: error.message }])
            return
          }
          toast.error(t('app.workflow.builder.save.failed'))
        },
      )
  }

  return { saving, save }
}
