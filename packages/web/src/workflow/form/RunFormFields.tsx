/*
 * Run-form field list (card E4 extraction): the WorkflowInputFields rows of a
 * workflow's start node, shared by the F3.3 run-form dialog and the builder's
 * test-run dialog so both render exactly the same labelled controls (the red
 * required star, the nine field types, the per-field R8 error line). The
 * hosts own the field states and the submit-time validation; this component
 * only derives the field list from the workflow and renders it.
 */
import type { ReactNode } from 'react'

import type { Workflow } from '@infinia/v2-protocol'

import { startInputs, type FieldState } from './fields.js'
import { WorkflowInputFields } from './WorkflowInputFields.js'

export interface RunFormFieldsProps {
  workflow: Workflow
  /** One editing state per field id (see fields.ts). */
  states: Record<string, FieldState>
  /** Per-field error line (already localized, `<label>：原因`). */
  errors: Record<string, string>
  update(id: string, next: Partial<FieldState>): void
  /** data-part prefix; defaults to the run form's `run-form`. */
  partPrefix?: string
}

export function RunFormFields({
  workflow,
  states,
  errors,
  update,
  partPrefix = 'run-form',
}: RunFormFieldsProps): ReactNode {
  const fields = startInputs(workflow)
  return <WorkflowInputFields fields={fields} states={states} errors={errors} update={update} partPrefix={partPrefix} />
}
