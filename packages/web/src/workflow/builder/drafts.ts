/*
 * Local drafts of the builder (card E2): a 500 ms-debounced per-workflow
 * draft in localStorage, offered for recovery on open only when its
 * `baseUpdatedAt` still equals the workflow's `updatedAt` (a stale draft —
 * the workflow changed elsewhere — is dropped). Removed on save and on
 * discard. Pure localStorage access; the debounce lives in the shell.
 */
import type { EditorDocumentData } from '../canvas/document.js'

export const DRAFT_KEY_PREFIX = 'infinia.workflow-draft.v1:'

export interface WorkflowDraft {
  version: 1
  /** ISO time the draft was written (shown in the recovery prompt). */
  savedAt: string
  /** The workflow's `updatedAt` the draft was based on. */
  baseUpdatedAt: string
  doc: EditorDocumentData
}

export function draftKey(workflowId: string): string {
  return `${DRAFT_KEY_PREFIX}${workflowId}`
}

/** Shape check so a corrupted or older-format entry is ignored, not thrown. */
function isDraft(value: unknown): value is WorkflowDraft {
  if (typeof value !== 'object' || value === null) return false
  const draft = value as Record<string, unknown>
  return (
    draft.version === 1 &&
    typeof draft.savedAt === 'string' &&
    typeof draft.baseUpdatedAt === 'string' &&
    typeof draft.doc === 'object' &&
    draft.doc !== null &&
    typeof (draft.doc as Record<string, unknown>).graph === 'object'
  )
}

/** The stored draft for `workflowId`, or null (absent, corrupt, unreadable). */
export function readDraft(workflowId: string): WorkflowDraft | null {
  try {
    const raw = window.localStorage.getItem(draftKey(workflowId))
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    return isDraft(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Overwrites the draft for `workflowId` with the current document. */
export function writeDraft(workflowId: string, doc: EditorDocumentData, baseUpdatedAt: string): void {
  const draft: WorkflowDraft = { version: 1, savedAt: new Date().toISOString(), baseUpdatedAt, doc }
  try {
    window.localStorage.setItem(draftKey(workflowId), JSON.stringify(draft))
  } catch {
    // A full or blocked storage must never break editing.
  }
}

/** Drops the draft (after a save, or when recovery is declined). */
export function clearDraft(workflowId: string): void {
  try {
    window.localStorage.removeItem(draftKey(workflowId))
  } catch {
    // Same story as writeDraft.
  }
}

/** Localized wall-clock text for the recovery prompt. */
export function draftTime(savedAt: string): string {
  const at = Date.parse(savedAt)
  return Number.isNaN(at) ? savedAt : new Date(at).toLocaleString()
}
