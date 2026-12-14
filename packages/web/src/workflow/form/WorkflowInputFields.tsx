/*
 * Shared run-input field renderer (§9.4 walkthrough fix 4): the nine field
 * types of the workflow start node (S-18「运行表单字段渲染」), extracted from
 * the F3.3 run form so the schedule-create dialog can collect the same
 * values — a schedule cannot ask for input at fire time, so the values
 * entered here are the fixed ones each triggered run starts with. File and
 * directory inputs pick through the Platform seam, exactly like the run form.
 * `partPrefix` lets each host brand its own data-part attributes while the
 * inner controls stay structurally identical (tests rely on them).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkflowGraphFieldDef } from '@infinia/v2-protocol'
import { Button, Switch } from '@infinia/v2-ui'

import { usePlatform } from '../../platform/PlatformProvider.js'
import type { FieldProblem, FieldState } from './fields.js'

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]'

const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'py-1.5 text-[length:var(--fs-14)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const TEXTAREA_CLASS = `${CONTROL_CLASS} min-h-[76px] resize-y align-top`

const MONO_TEXTAREA_CLASS = `${CONTROL_CLASS} min-h-[76px] resize-y align-top font-[family-name:var(--mono)] text-[length:var(--fs-13)]`

const ERROR_CLASS = 'mt-1 text-[length:var(--fs-13)] text-[color:var(--danger)]'

const ROW_CLASS = 'grid grid-cols-[150px_1fr] items-start gap-3 border-b border-[color:var(--border)] py-3'

const PATH_CLASS =
  'flex h-[34px] min-w-0 flex-1 items-center truncate rounded-[var(--r-sm)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg-subtle)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]'

/** Electron's picker attaches an absolute path to the File object; browsers do not, so the name falls back. */
function filePathOf(file: File): string {
  const candidate = (file as { path?: unknown }).path
  return typeof candidate === 'string' && candidate !== '' ? candidate : file.name
}

const PROBLEM_KEYS = {
  required: 'app.workflow.form.reason.required',
  number: 'app.workflow.form.reason.number',
  rangeMin: 'app.workflow.form.reason.rangeMin',
  rangeMax: 'app.workflow.form.reason.rangeMax',
  range: 'app.workflow.form.reason.range',
  json: 'app.workflow.form.reason.json',
  notArray: 'app.workflow.form.reason.notArray',
  notObject: 'app.workflow.form.reason.notObject',
} as const satisfies Record<FieldProblem['kind'], string>

/** The slice of i18next's `t` the problem formatter needs (tabTitle.ts pattern). */
type Translate = (key: string, params?: Record<string, string | number>) => string

/** Formats one field-level reason (`<label>：原因` rides the fieldError key). */
export function problemText(problem: FieldProblem, t: Translate): string {
  switch (problem.kind) {
    case 'rangeMin':
      return t(PROBLEM_KEYS[problem.kind], { min: problem.min })
    case 'rangeMax':
      return t(PROBLEM_KEYS[problem.kind], { max: problem.max })
    case 'range':
      return t(PROBLEM_KEYS[problem.kind], { min: problem.min, max: problem.max })
    default:
      return t(PROBLEM_KEYS[problem.kind])
  }
}

export interface WorkflowInputFieldsProps {
  fields: WorkflowGraphFieldDef[]
  /** One editing state per field id (see fields.ts). */
  states: Record<string, FieldState>
  /** Per-field error line (already localized, `<label>：原因`). */
  errors: Record<string, string>
  update(id: string, next: Partial<FieldState>): void
  /** data-part prefix; defaults to the run form's `run-form`. */
  partPrefix?: string
}

export function WorkflowInputFields({
  fields,
  states,
  errors,
  update,
  partPrefix = 'run-form',
}: WorkflowInputFieldsProps): ReactNode {
  const { t } = useTranslation()
  const platform = usePlatform()

  const pickFile = (field: WorkflowGraphFieldDef): void => {
    void platform.pickFiles({ multiple: false }).then((files) => {
      const file = files[0]
      if (file !== undefined) update(field.id, { raw: filePathOf(file) })
    })
  }

  const pickDirectory = (field: WorkflowGraphFieldDef): void => {
    void platform.pickDirectory().then((path) => {
      if (path !== null && path !== '') update(field.id, { raw: path })
    })
  }

  const control = (field: WorkflowGraphFieldDef): ReactNode => {
    const state = states[field.id] ?? { raw: '', checked: false }
    if (field.type === 'boolean') {
      return (
        <Switch
          checked={state.checked}
          onCheckedChange={(checked) => update(field.id, { checked })}
          aria-label={field.label}
          data-part={`${partPrefix}-switch`}
          data-field={field.id}
          className="cursor-pointer"
        />
      )
    }
    if (field.type === 'choice') {
      return (
        <select
          aria-label={field.label}
          data-part={`${partPrefix}-choice`}
          data-field={field.id}
          value={state.raw}
          onChange={(event) => update(field.id, { raw: event.target.value })}
          className={`${CONTROL_CLASS} h-[34px] cursor-pointer`}
        >
          <option value="">{t('app.workflow.form.chooseOption')}</option>
          {(field.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )
    }
    if (field.type === 'file' || field.type === 'directory') {
      const empty = state.raw.trim() === ''
      return (
        <div className="flex items-center gap-2">
          <span data-part={`${partPrefix}-path`} data-field={field.id} className={PATH_CLASS}>
            {empty ? t('app.workflow.form.fileEmpty') : state.raw}
          </span>
          <Button
            type="button"
            variant="outline"
            data-part={`${partPrefix}-pick`}
            data-field={field.id}
            onClick={() => (field.type === 'file' ? pickFile(field) : pickDirectory(field))}
          >
            {t(field.type === 'file' ? 'app.workflow.form.pickFile' : 'app.workflow.form.pickDirectory')}
          </Button>
        </div>
      )
    }
    if (field.type === 'text' || field.type === 'array' || field.type === 'object') {
      return (
        <textarea
          aria-label={field.label}
          data-part={`${partPrefix}-textarea`}
          data-field={field.id}
          value={state.raw}
          onChange={(event) => update(field.id, { raw: event.target.value })}
          placeholder={field.type === 'text' ? undefined : '{"a": 1}'}
          className={field.type === 'text' ? TEXTAREA_CLASS : MONO_TEXTAREA_CLASS}
        />
      )
    }
    return (
      <input
        aria-label={field.label}
        data-part={`${partPrefix}-input`}
        data-field={field.id}
        type={field.type === 'number' ? 'number' : 'text'}
        value={state.raw}
        min={field.min}
        max={field.max}
        onChange={(event) => update(field.id, { raw: event.target.value })}
        className={`${CONTROL_CLASS} h-[34px]`}
      />
    )
  }

  return (
    <>
      {fields.map((field) => (
        <div key={field.id} data-part={`${partPrefix}-row`} data-field={field.id} className={ROW_CLASS}>
          <div className="pt-1.5">
            <span className={LABEL_CLASS}>{field.label}</span>
            {field.required === true ? (
              <span aria-hidden className="ml-1 text-[color:var(--danger)]">*</span>
            ) : null}
          </div>
          <div>
            {control(field)}
            {errors[field.id] !== undefined ? (
              <p role="alert" data-part={`${partPrefix}-error`} data-field={field.id} className={ERROR_CLASS}>
                {errors[field.id]}
              </p>
            ) : null}
          </div>
        </div>
      ))}
    </>
  )
}
