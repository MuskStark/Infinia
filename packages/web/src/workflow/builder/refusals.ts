/*
 * Refusal copy lookup (card E2, ui-workflow R17): maps a canvas operation
 * refusal to its builder i18n key. One slot per `OperationError` code under
 * `app.workflow.builder.refuse.*`; the start-node refusals are per action —
 * deleting and duplicating carry distinct copy — so the caller names the
 * action.
 */
import type { OperationError } from '../canvas/operations.js'

/** The canvas interaction a refusal came from (copy differs per action). */
export type RefusalAction = 'connect' | 'delete' | 'duplicate'

/** The i18n key for one refusal (never empty — every code has a slot). */
export function refusalKey(code: OperationError, action: RefusalAction): string {
  if (code === 'START_REQUIRED') {
    return action === 'duplicate'
      ? 'app.workflow.builder.refuse.START_COPY'
      : 'app.workflow.builder.refuse.START_REQUIRED'
  }
  return `app.workflow.builder.refuse.${code}`
}
