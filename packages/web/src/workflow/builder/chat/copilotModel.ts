/*
 * The model the AI 对话框 was switched to, per workflow (ui-workflow R39):
 * remembered in local storage so the pick comes back when the page reopens.
 * `null` (or nothing stored) means the copilot follows the settings default
 * model. Like the conversation's storage, every access degrades quietly when
 * storage is missing or throws.
 */
export const COPILOT_MODEL_PREFIX = 'infinia.workflow.copilotModel.'

function localStorageOrNull(): Storage | null {
  try {
    return typeof window === 'undefined' || window.localStorage === undefined ? null : window.localStorage
  } catch {
    return null
  }
}

/** The remembered model id of a workflow; null when it follows the default. */
export function readCopilotModel(workflowId: string): string | null {
  const storage = localStorageOrNull()
  if (storage === null) return null
  try {
    return storage.getItem(`${COPILOT_MODEL_PREFIX}${workflowId}`) || null
  } catch {
    return null
  }
}

/** Remembers the model id (null = follow the default); a failing or missing storage is ignored. */
export function writeCopilotModel(workflowId: string, modelId: string | null): void {
  const storage = localStorageOrNull()
  if (storage === null) return
  try {
    if (modelId === null) storage.removeItem(`${COPILOT_MODEL_PREFIX}${workflowId}`)
    else storage.setItem(`${COPILOT_MODEL_PREFIX}${workflowId}`, modelId)
  } catch {
    // A locked storage is the same as no storage.
  }
}

/** Forgets the pick; a failing or missing storage is ignored. */
export function clearCopilotModel(workflowId: string): void {
  writeCopilotModel(workflowId, null)
}
