/*
 * The local copy of a workflow's copilot conversation (ui-workflow R30): the
 * panel restores what it shows last time and persists the text turns as they
 * settle. Storage is reached through `window.localStorage` and may be
 * missing or throw (a disabled storage, a sandboxed frame) — every access
 * degrades to "no persistence" instead of breaking the panel.
 */
import { clearCopilotHistory, readCopilotHistory, writeCopilotHistory, type StoredTurn } from './copilotHistory.js'


function localStorageOrNull(): Storage | null {
  try {
    return typeof window === 'undefined' || window.localStorage === undefined ? null : window.localStorage
  } catch {
    return null
  }
}

/** The stored conversation of a workflow; `[]` when nothing (readable) is stored. */
export function readLocalCopilotHistory(workflowId: string): StoredTurn[] {
  const storage = localStorageOrNull()
  return storage === null ? [] : readCopilotHistory(storage, workflowId)
}

/** Persists the text turns of a conversation; a failing or missing storage is ignored. */
export function writeLocalCopilotHistory(workflowId: string, turns: readonly StoredTurn[]): void {
  const storage = localStorageOrNull()
  if (storage !== null) writeCopilotHistory(storage, workflowId, turns)
}

/** Forgets a workflow's conversation; a failing or missing storage is ignored. */
export function clearLocalCopilotHistory(workflowId: string): void {
  const storage = localStorageOrNull()
  if (storage !== null) {
    try {
      clearCopilotHistory(storage, workflowId)
    } catch {
      // A locked storage is the same as no storage.
    }
  }
}
