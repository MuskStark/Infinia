/*
 * Which canvas the 「工作流」 entry opens (ui-workflow R40): the builder
 * remembers the workflow it shows in local storage, and the entry route
 * resolves that id against the workflow list. Storage is reached through
 * `window.localStorage` and may be missing or throw (a disabled storage, a
 * sandboxed frame) — every access degrades to "no memory" instead of
 * breaking the entry. Pure decision logic lives in `pickEntryWorkflow`.
 */

export const LAST_OPENED_KEY = 'infinia.workflow.lastOpened'

function localStorageOrNull(): Storage | null {
  try {
    return typeof window === 'undefined' || window.localStorage === undefined ? null : window.localStorage
  } catch {
    return null
  }
}

/** The id of the workflow the builder last showed; null when none is remembered. */
export function readLastOpened(): string | null {
  const storage = localStorageOrNull()
  if (storage === null) return null
  try {
    const value = storage.getItem(LAST_OPENED_KEY)
    return typeof value === 'string' && value !== '' ? value : null
  } catch {
    return null
  }
}

/** Remembers `workflowId` as the last opened one; a failing storage is ignored. */
export function writeLastOpened(workflowId: string): void {
  const storage = localStorageOrNull()
  if (storage === null) return
  try {
    storage.setItem(LAST_OPENED_KEY, workflowId)
  } catch {
    // No storage, no memory: the entry falls back to the most recent workflow.
  }
}

/**
 * The workflow the entry opens: the remembered one while it still exists,
 * else the first of the list (the server answers newest first), else null
 * when there is nothing to open.
 */
export function pickEntryWorkflow(
  workflows: readonly { readonly id: string }[],
  lastOpenedId: string | null,
): string | null {
  if (lastOpenedId !== null && workflows.some((workflow) => workflow.id === lastOpenedId)) return lastOpenedId
  return workflows[0]?.id ?? null
}
