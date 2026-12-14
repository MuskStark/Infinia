/*
 * Refusal copy lookup (card W4, ui-workflow R17): maps a canvas operation
 * refusal to its i18n key. One slot per `OperationError` code under
 * `app.workflow.editor.refuse.*`; the start-node refusals are per action —
 * deleting toasts 「开始节点不能删除」, duplicating 「开始节点不能复制」
 * (R17 as revised 2026-12-14) — so the caller names the action.
 */
import type { OperationError } from '../canvas/operations.js'

/** The canvas interaction a refusal came from (R17 copy differs per action). */
export type RefusalAction = 'connect' | 'delete' | 'duplicate'

/** The i18n key for one refusal (never empty — every code has a slot). */
export function refusalKey(code: OperationError, action: RefusalAction): string {
  if (code === 'START_REQUIRED') {
    return action === 'duplicate'
      ? 'app.workflow.editor.refuse.START_COPY'
      : 'app.workflow.editor.refuse.START_REQUIRED'
  }
  return `app.workflow.editor.refuse.${code}`
}
