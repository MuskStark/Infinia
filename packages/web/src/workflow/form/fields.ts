/*
 * Run-form field logic (card F3.3, S-18「运行表单字段渲染」): pure helpers
 * over the start node's FieldDef list (S-10 图模型). The component keeps one
 * FieldState per field — `raw` is the control's text (path text for
 * file/directory, JSON text for array/object, the option value for choice)
 * and `checked` carries the boolean switch. Validation here is the R8 gate:
 * required empties, number bounds and JSON parse failures block submission;
 * the server re-validates and answers 422 with details.errors[].
 */
import type { JsonValue, Workflow, WorkflowGraphFieldDef } from '@infinia/v2-protocol'

/** Per-field editing state (see module comment). */
export interface FieldState {
  raw: string
  checked: boolean
}

/** One field-level reason the submit is blocked (R8: `<label> + 原因`). */
export type FieldProblem =
  | { kind: 'required' }
  | { kind: 'number' }
  | { kind: 'rangeMin'; min: number }
  | { kind: 'rangeMax'; max: number }
  | { kind: 'range'; min: number; max: number }
  | { kind: 'json' }
  | { kind: 'notArray' }
  | { kind: 'notObject' }

export type FieldValueResult = { ok: true; value?: JsonValue } | { ok: false; problem: FieldProblem }

/** The start node's input definitions; a graph without a usable start yields []. */
export function startInputs(workflow: Workflow): WorkflowGraphFieldDef[] {
  for (const node of workflow.graph.nodes) {
    if (node.type === 'start') return node.inputs
  }
  return []
}

/** Initial state from the FieldDef default (E11: object prefill `{"a":1}`). */
export function initialFieldState(field: WorkflowGraphFieldDef): FieldState {
  const fallback: FieldState = { raw: '', checked: false }
  if (field.type === 'boolean') {
    return { raw: '', checked: field.default === true }
  }
  if (field.default === undefined || field.default === null) return fallback
  if (field.type === 'number') {
    return { raw: typeof field.default === 'number' ? String(field.default) : '', checked: false }
  }
  if (field.type === 'array' || field.type === 'object') {
    return { raw: JSON.stringify(field.default), checked: false }
  }
  return { raw: typeof field.default === 'string' ? field.default : '', checked: false }
}

/**
 * Initial state from an existing fixed input value (card W5 edit mode, R24):
 * the schedule's `input[field.id]` seeds the control so the dialog opens
 * prefilled; a missing value falls back to the field's default.
 */
export function fieldStateFromValue(field: WorkflowGraphFieldDef, value: unknown): FieldState {
  if (field.type === 'boolean') return { raw: '', checked: value === true }
  if (value === undefined || value === null) return initialFieldState(field)
  if (field.type === 'number') {
    return { raw: typeof value === 'number' ? String(value) : '', checked: false }
  }
  if (field.type === 'array' || field.type === 'object') {
    return { raw: JSON.stringify(value), checked: false }
  }
  return { raw: typeof value === 'string' ? value : '', checked: false }
}

function isEmpty(field: WorkflowGraphFieldDef, state: FieldState): boolean {
  if (field.type === 'boolean') return false
  if (field.type === 'choice' || field.type === 'file' || field.type === 'directory') {
    return state.raw.trim() === ''
  }
  return state.raw === '' || state.raw.trim() === ''
}

/**
 * Validates one field and produces its run-input value. `undefined` values
 * (optional empties) are omitted from the payload by the caller; booleans
 * always carry their checked state.
 */
export function fieldResult(field: WorkflowGraphFieldDef, state: FieldState): FieldValueResult {
  if (field.type === 'boolean') return { ok: true, value: state.checked }
  if (isEmpty(field, state)) {
    return field.required === true ? { ok: false, problem: { kind: 'required' } } : { ok: true }
  }
  if (field.type === 'number') {
    const parsed = Number(state.raw.trim())
    if (!Number.isFinite(parsed)) return { ok: false, problem: { kind: 'number' } }
    const hasMin = typeof field.min === 'number'
    const hasMax = typeof field.max === 'number'
    if (hasMin && hasMax && (parsed < field.min! || parsed > field.max!)) {
      return { ok: false, problem: { kind: 'range', min: field.min!, max: field.max! } }
    }
    if (hasMin && parsed < field.min!) return { ok: false, problem: { kind: 'rangeMin', min: field.min! } }
    if (hasMax && parsed > field.max!) return { ok: false, problem: { kind: 'rangeMax', max: field.max! } }
    return { ok: true, value: parsed }
  }
  if (field.type === 'array' || field.type === 'object') {
    let parsed: unknown
    try {
      parsed = JSON.parse(state.raw) as unknown
    } catch {
      return { ok: false, problem: { kind: 'json' } }
    }
    if (field.type === 'array' && !Array.isArray(parsed)) return { ok: false, problem: { kind: 'notArray' } }
    if (field.type === 'object' && (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object')) {
      return { ok: false, problem: { kind: 'notObject' } }
    }
    return { ok: true, value: parsed as JsonValue }
  }
  if (field.type === 'choice' || field.type === 'file' || field.type === 'directory') {
    return { ok: true, value: state.raw.trim() }
  }
  return { ok: true, value: state.raw }
}
