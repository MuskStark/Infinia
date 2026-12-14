/*
 * Start-node form (card W4, ui-workflow R18): one row per input field — id,
 * type (the nine FieldDef types), label, required switch; `number` gains
 * min/max, `choice` the options editor. Rows add / remove and move up/down.
 * Every control commits its field edit as one history step (blur / Enter /
 * change, R20); the id and type change is validated live through the shared
 * problem list (R19 nodeId:'start' rows surface in the inspector header).
 */
import { Switch } from '@infinia/v2-ui'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  WorkflowGraphFieldTypes,
  type WorkflowGraphFieldDef,
  type WorkflowGraphNode,
} from '@infinia/v2-protocol'

import type { NodePatch } from '../../canvas/operations.js'

import { CommittedInput } from './draft.js'

export interface StartFormProps {
  node: Extract<WorkflowGraphNode, { type: 'start' }>
  onCommit(patch: NodePatch): void
}

const FIELD_TYPES = WorkflowGraphFieldTypes

const ROW_CLASS = 'flex flex-col gap-1.5 border-b border-[color:var(--border)] py-2.5 last:border-b-0'

const LABEL_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 py-1 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const SMALL_BUTTON_CLASS =
  'h-6 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'

/** Rebuilds a field def for a new type, keeping id/label/required (and the
 * extras only the type can carry). */
function retyped(def: WorkflowGraphFieldDef, nextType: (typeof FIELD_TYPES)[number]): WorkflowGraphFieldDef {
  const next: WorkflowGraphFieldDef = { id: def.id, type: nextType, label: def.label }
  if (def.required === true) next.required = true
  if (nextType === 'number') {
    if (def.min !== undefined) next.min = def.min
    if (def.max !== undefined) next.max = def.max
  }
  if (nextType === 'choice') {
    next.options = def.options !== undefined && def.options.length > 0 ? def.options : [{ value: '', label: '' }]
  }
  return next
}

/** Writes one bound, dropping the key when cleared (S-10 shape stays clean). */
function dropBound(def: WorkflowGraphFieldDef, key: 'min' | 'max', next: number | undefined): WorkflowGraphFieldDef {
  if (key === 'min') {
    const { min: _dropped, ...rest } = def
    return next === undefined ? (rest as WorkflowGraphFieldDef) : { ...rest, min: next }
  }
  const { max: _dropped, ...rest } = def
  return next === undefined ? (rest as WorkflowGraphFieldDef) : { ...rest, max: next }
}

export function StartForm({ node, onCommit }: StartFormProps): ReactNode {
  const { t } = useTranslation()
  const inputs = node.inputs

  const writeInputs = (next: WorkflowGraphFieldDef[]): void => {
    onCommit({ inputs: next })
  }

  const patchAt = (index: number, patch: Partial<WorkflowGraphFieldDef>): void => {
    writeInputs(inputs.map((def, at) => (at === index ? ({ ...def, ...patch } as WorkflowGraphFieldDef) : def)))
  }

  return (
    <div data-part="inspector-start-form">
      <p className="mb-1 text-[length:var(--fs-12)] font-medium text-[color:var(--text-3)]">
        {t('app.workflow.editor.field.title')}
      </p>
      {inputs.map((def, index) => (
        <div key={`${def.id}-${index}`} data-part="start-field-row" data-field-id={def.id} className={ROW_CLASS}>
          <div className="flex items-end gap-1.5">
            <label className="min-w-0 flex-1">
              <span className={LABEL_CLASS}>{t('app.workflow.editor.field.id')}</span>
              <CommittedInput
                className={`${CONTROL_CLASS} mt-0.5 font-[family-name:var(--mono)]`}
                aria-label={`${t('app.workflow.editor.field.id')} ${index + 1}`}
                value={def.id}
                onCommit={(next) => {
                  patchAt(index, { id: next })
                }}
              />
            </label>
            <label className="w-28 shrink-0">
              <span className={LABEL_CLASS}>{t('app.workflow.editor.field.type')}</span>
              <select
                aria-label={`${t('app.workflow.editor.field.type')} ${index + 1}`}
                value={def.type}
                onChange={(event) => {
                  const next = event.target.value as (typeof FIELD_TYPES)[number]
                  writeInputs(inputs.map((entry, at) => (at === index ? retyped(entry, next) : entry)))
                }}
                className={`${CONTROL_CLASS} mt-0.5 cursor-pointer`}
              >
                {FIELD_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`app.workflow.editor.fieldType.${type}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex items-end gap-1.5">
            <label className="min-w-0 flex-1">
              <span className={LABEL_CLASS}>{t('app.workflow.editor.field.label')}</span>
              <CommittedInput
                className={`${CONTROL_CLASS} mt-0.5`}
                aria-label={`${t('app.workflow.editor.field.label')} ${index + 1}`}
                value={def.label}
                onCommit={(next) => {
                  patchAt(index, { label: next })
                }}
              />
            </label>
            <label className="flex shrink-0 items-center gap-1 pb-1">
              <Switch
                checked={def.required === true}
                onCheckedChange={(checked) => {
                  // required:false is stored absent (S-10 FieldDef shape).
                  const rest = inputs.map((entry, at) => ({ ...entry }))
                  const current = rest[index]
                  if (current !== undefined) {
                    const { required: _dropped, ...without } = current
                    rest[index] = checked ? { ...without, required: true } : (without as WorkflowGraphFieldDef)
                  }
                  writeInputs(rest)
                }}
                aria-label={`${t('app.workflow.editor.field.required')} ${index + 1}`}
                data-part="start-field-required"
                className="cursor-pointer"
              />
              <span className={LABEL_CLASS}>{t('app.workflow.editor.field.required')}</span>
            </label>
          </div>
          {def.type === 'number' ? (
            <div className="flex items-end gap-1.5">
              <label className="min-w-0 flex-1">
                <span className={LABEL_CLASS}>{t('app.workflow.editor.field.min')}</span>
                <NumberControl
                  ariaLabel={`${t('app.workflow.editor.field.min')} ${index + 1}`}
                  value={def.min}
                  onCommit={(next) => {
                    writeInputs(inputs.map((entry, at) => (at === index ? dropBound(entry, 'min', next) : entry)))
                  }}
                />
              </label>
              <label className="min-w-0 flex-1">
                <span className={LABEL_CLASS}>{t('app.workflow.editor.field.max')}</span>
                <NumberControl
                  ariaLabel={`${t('app.workflow.editor.field.max')} ${index + 1}`}
                  value={def.max}
                  onCommit={(next) => {
                    writeInputs(inputs.map((entry, at) => (at === index ? dropBound(entry, 'max', next) : entry)))
                  }}
                />
              </label>
            </div>
          ) : null}
          {def.type === 'choice' ? (
            <ChoiceOptions
              index={index}
              options={def.options ?? []}
              onOptions={(options) => {
                patchAt(index, { options })
              }}
            />
          ) : null}
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={`${t('app.workflow.editor.field.moveUp')} ${index + 1}`}
              disabled={index === 0}
              onClick={() => {
                const next = [...inputs]
                const [moved] = next.splice(index, 1)
                if (moved === undefined) return
                next.splice(index - 1, 0, moved)
                writeInputs(next)
              }}
              className={SMALL_BUTTON_CLASS + ' disabled:cursor-not-allowed disabled:opacity-50'}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={`${t('app.workflow.editor.field.moveDown')} ${index + 1}`}
              disabled={index === inputs.length - 1}
              onClick={() => {
                const next = [...inputs]
                const [moved] = next.splice(index, 1)
                if (moved === undefined) return
                next.splice(index + 1, 0, moved)
                writeInputs(next)
              }}
              className={SMALL_BUTTON_CLASS + ' disabled:cursor-not-allowed disabled:opacity-50'}
            >
              ↓
            </button>
            <button
              type="button"
              aria-label={`${t('app.workflow.editor.field.remove')} ${index + 1}`}
              onClick={() => {
                writeInputs(inputs.filter((_, at) => at !== index))
              }}
              className={SMALL_BUTTON_CLASS}
            >
              ✕
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        data-part="start-field-add"
        onClick={() => {
          const suffix = nextFieldSuffix(inputs)
          writeInputs([...inputs, { id: `field${suffix}`, type: 'string', label: '' }])
        }}
        className="mt-2 h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
      >
        {t('app.workflow.editor.field.add')}
      </button>
    </div>
  )
}

/** First free `fieldN` suffix so the fresh id never collides (S-10 唯一). */
function nextFieldSuffix(inputs: readonly WorkflowGraphFieldDef[]): string {
  const used = new Set(inputs.map((def) => def.id))
  let n = inputs.length + 1
  while (used.has(`field${String(n)}`)) n += 1
  return String(n)
}

/** min/max draft: empty clears the bound, a finite number writes it. */
function NumberControl({
  value,
  onCommit,
  ariaLabel,
}: {
  value: number | undefined
  onCommit(next: number | undefined): void
  ariaLabel: string
}): ReactNode {
  return (
    <CommittedInput
      className={`${CONTROL_CLASS} mt-0.5`}
      aria-label={ariaLabel}
      value={value === undefined ? '' : String(value)}
      onCommit={(text) => {
        const trimmed = text.trim()
        if (trimmed === '') onCommit(undefined)
        else if (Number.isFinite(Number(trimmed))) onCommit(Number(trimmed))
      }}
    />
  )
}

/** The choice options editor: value/label pairs, add / remove (R18). */
function ChoiceOptions({
  index,
  options,
  onOptions,
}: {
  index: number
  options: Array<{ value: string; label: string }>
  onOptions(options: Array<{ value: string; label: string }>): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="start-field-options">
      <p className={LABEL_CLASS}>{t('app.workflow.editor.field.options')}</p>
      {options.map((option, at) => (
        <div key={`${option.value}-${at}`} className="mt-0.5 flex items-center gap-1.5">
          <CommittedInput
            className={CONTROL_CLASS}
            aria-label={`${t('app.workflow.editor.field.option.value')} ${index + 1}-${at + 1}`}
            value={option.value}
            onCommit={(next) => {
              onOptions(options.map((entry, at2) => (at2 === at ? { ...entry, value: next } : entry)))
            }}
          />
          <CommittedInput
            className={CONTROL_CLASS}
            aria-label={`${t('app.workflow.editor.field.option.label')} ${index + 1}-${at + 1}`}
            value={option.label}
            onCommit={(next) => {
              onOptions(options.map((entry, at2) => (at2 === at ? { ...entry, label: next } : entry)))
            }}
          />
          <button
            type="button"
            aria-label={`${t('app.workflow.editor.field.optionRemove')} ${index + 1}-${at + 1}`}
            onClick={() => {
              onOptions(options.filter((_, at2) => at2 !== at))
            }}
            className={SMALL_BUTTON_CLASS}
          >
            ✕
          </button>
        </div>
      ))}
      <button
        type="button"
        aria-label={`${t('app.workflow.editor.field.optionAdd')} ${index + 1}`}
        onClick={() => {
          onOptions([...options, { value: '', label: '' }])
        }}
        className={SMALL_BUTTON_CLASS + ' mt-1'}
      >
        {t('app.workflow.editor.field.optionAdd')}
      </button>
    </div>
  )
}
