/*
 * One start-input field card (card E3): name (sanitized on blur, duplicates
 * and empties flagged inline), display name, the nine types, "Required at
 * run", the per-type extras (choice options, number bounds), the default
 * value behind an enable switch, a `{{input.<name>}}` chip that copies on
 * click and a delete icon.
 */
import type { ReactNode } from 'react'
import { Switch } from '@infinia/v2-ui'
import type { JsonValue, WorkflowGraphFieldDef } from '@infinia/v2-protocol'

import { CommittedInput, CommittedTextarea, CONTROL_CLASS, ERROR_CLASS, LABEL_CLASS } from './draft.js'
import { useCopy } from './clipboard.js'
import { JsonEditor } from './valueEditors.js'

const CARD_CLASS = 'flex flex-col gap-1.5 rounded-[var(--r-md)] border border-[color:var(--border)] p-2'

const SMALL_BUTTON_CLASS =
  'h-6 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'

/** Sanitizes a field id on blur: `[a-z][a-z0-9_]*`, ≤ 64 chars. */
export function sanitizeFieldId(raw: string): string {
  let id = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^_+/, '')
    .replace(/_+$/, '')
    .slice(0, 64)
  if (id === '') id = 'field'
  if (/^[0-9]/.test(id)) id = `f${id}`
  return id
}

/** Rebuilds a field def for a new type, keeping the extras that type carries. */
export function retyped(def: WorkflowGraphFieldDef, nextType: string): WorkflowGraphFieldDef {
  const next: WorkflowGraphFieldDef = { id: def.id, type: nextType as WorkflowGraphFieldDef['type'], label: def.label }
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

export interface StartFieldCardProps {
  def: WorkflowGraphFieldDef
  index: number
  inputs: readonly WorkflowGraphFieldDef[]
  t: (key: string, params?: Record<string, string | number>) => string
  onPatch(patch: Partial<WorkflowGraphFieldDef>): void
  onRemove(): void
}

export function StartFieldCard({ def, index, inputs, t, onPatch, onRemove }: StartFieldCardProps): ReactNode {
  const copy = useCopy()
  const duplicates = inputs.filter((entry) => entry.id === def.id).length > 1
  const nameEmpty = def.id === ''
  const aria = `${t('app.workflow.builder.start.field')} ${String(index + 1)}`
  return (
    <div className={CARD_CLASS} data-part="start-field-card" data-testid="start-field-card" data-field-id={def.id}>
      <div className="flex items-center gap-1.5">
        <label className="min-w-0 flex-1">
          <span className={LABEL_CLASS}>{t('app.workflow.builder.start.name')}</span>
          <CommittedInput
            className={`${CONTROL_CLASS} mt-0.5 font-[family-name:var(--mono)]`}
            aria-label={`${t('app.workflow.builder.start.name')} ${aria}`}
            value={def.id}
            invalid={duplicates || nameEmpty}
            onCommit={(next) => {
              onPatch({ id: sanitizeFieldId(next) })
            }}
          />
        </label>
        <button
          type="button"
          aria-label={`${t('app.workflow.builder.start.delete')} ${aria}`}
          data-part="start-field-remove"
          data-testid="start-field-remove"
          onClick={onRemove}
          className={`${SMALL_BUTTON_CLASS} mt-3.5 text-[color:var(--danger)] hover:bg-[color:var(--danger-soft)]`}
        >
          ✕
        </button>
      </div>
      {nameEmpty ? (
        <p role="alert" className={ERROR_CLASS}>
          {t('app.workflow.builder.start.nameEmpty')}
        </p>
      ) : null}
      {duplicates ? (
        <p role="alert" data-part="duplicate-name" data-testid="duplicate-name" className={ERROR_CLASS}>
          {t('app.workflow.builder.start.duplicate')}
        </p>
      ) : null}
      <div className="flex items-end gap-1.5">
        <label className="min-w-0 flex-1">
          <span className={LABEL_CLASS}>{t('app.workflow.builder.start.label')}</span>
          <CommittedInput
            className={`${CONTROL_CLASS} mt-0.5`}
            aria-label={`${t('app.workflow.builder.start.label')} ${aria}`}
            value={def.label}
            onCommit={(next) => {
              onPatch({ label: next })
            }}
          />
        </label>
        <label className="w-28 shrink-0">
          <span className={LABEL_CLASS}>{t('app.workflow.builder.start.type')}</span>
          <select
            aria-label={`${t('app.workflow.builder.start.type')} ${aria}`}
            value={def.type}
            onChange={(event) => {
              onPatch(retyped(def, event.target.value) as Partial<WorkflowGraphFieldDef>)
            }}
            className={`${CONTROL_CLASS} mt-0.5 cursor-pointer`}
          >
            {FIELD_TYPE_CHOICES.map((type) => (
              <option key={type} value={type}>
                {t(`app.workflow.builder.type.${type}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex items-center gap-1.5">
        <Switch
          checked={def.required === true}
          onCheckedChange={(checked) => {
            const { required: _dropped, ...rest } = def
            onPatch((checked ? { ...rest, required: true } : rest) as Partial<WorkflowGraphFieldDef>)
          }}
          aria-label={`${t('app.workflow.builder.start.requiredAtRun')} ${aria}`}
          data-part="start-field-required"
          className="cursor-pointer"
        />
        <span className="text-[length:var(--fs-12)] text-[color:var(--text-2)]">
          {t('app.workflow.builder.start.requiredAtRun')}
        </span>
      </label>

      {def.type === 'number' ? (
        <div className="flex items-end gap-1.5">
          <label className="min-w-0 flex-1">
            <span className={LABEL_CLASS}>{t('app.workflow.builder.start.min')}</span>
            <BoundInput
              ariaLabel={`${t('app.workflow.builder.start.min')} ${aria}`}
              value={def.min}
              onCommit={(next) => {
                const { min: _dropped, ...rest } = def
                onPatch((next === undefined ? rest : { ...rest, min: next }) as Partial<WorkflowGraphFieldDef>)
              }}
            />
          </label>
          <label className="min-w-0 flex-1">
            <span className={LABEL_CLASS}>{t('app.workflow.builder.start.max')}</span>
            <BoundInput
              ariaLabel={`${t('app.workflow.builder.start.max')} ${aria}`}
              value={def.max}
              onCommit={(next) => {
                const { max: _dropped, ...rest } = def
                onPatch((next === undefined ? rest : { ...rest, max: next }) as Partial<WorkflowGraphFieldDef>)
              }}
            />
          </label>
        </div>
      ) : null}

      {def.type === 'choice' ? (
        <ChoiceOptionsEditor
          options={def.options ?? []}
          aria={aria}
          t={t}
          onOptions={(options) => {
            onPatch({ options })
          }}
        />
      ) : null}

      <DefaultValueRow def={def} aria={aria} t={t} onDefault={(value) => onPatch({ default: value })} />

      <button
        type="button"
        data-part="start-field-chip"
        data-testid="start-field-chip"
        onClick={() => {
          copy(`{{input.${def.id}}}`)
        }}
        className="self-start rounded-full border border-[color:var(--border-strong)] bg-[color:var(--bg-muted)] px-2 py-0.5 font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]"
        title={t('app.workflow.builder.start.copy')}
      >
        {`{{input.${def.id}}}`}
      </button>
    </div>
  )
}

const FIELD_TYPE_CHOICES = [
  'string',
  'text',
  'number',
  'boolean',
  'choice',
  'file',
  'directory',
  'array',
  'object',
] as const

/** min/max draft: empty clears the bound, a finite number writes it. */
function BoundInput({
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
      className={CONTROL_CLASS}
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

/** The choice options editor: value + label rows, add / remove. */
function ChoiceOptionsEditor({
  options,
  aria,
  t,
  onOptions,
}: {
  options: readonly { value: string; label: string }[]
  aria: string
  t: (key: string, params?: Record<string, string | number>) => string
  onOptions(options: { value: string; label: string }[]): void
}): ReactNode {
  return (
    <div data-part="start-field-options" data-testid="start-field-options">
      <p className={LABEL_CLASS}>{t('app.workflow.builder.start.options')}</p>
      {options.map((option, at) => (
        <div key={`${option.value}-${String(at)}`} className="mt-0.5 flex items-center gap-1.5">
          <CommittedInput
            className={CONTROL_CLASS}
            aria-label={`${t('app.workflow.builder.start.optionValue')} ${aria}-${String(at + 1)}`}
            value={option.value}
            onCommit={(next) => {
              onOptions(options.map((entry, at2) => (at2 === at ? { ...entry, value: next } : entry)))
            }}
          />
          <CommittedInput
            className={CONTROL_CLASS}
            aria-label={`${t('app.workflow.builder.start.optionLabel')} ${aria}-${String(at + 1)}`}
            value={option.label}
            onCommit={(next) => {
              onOptions(options.map((entry, at2) => (at2 === at ? { ...entry, label: next } : entry)))
            }}
          />
          <button
            type="button"
            aria-label={`${t('app.workflow.builder.start.optionRemove')} ${aria}-${String(at + 1)}`}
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
        aria-label={`${t('app.workflow.builder.start.optionAdd')} ${aria}`}
        data-part="start-option-add"
        data-testid="start-option-add"
        onClick={() => {
          onOptions([...options, { value: '', label: '' }])
        }}
        className={`${SMALL_BUTTON_CLASS} mt-1`}
      >
        {t('app.workflow.builder.start.optionAdd')}
      </button>
    </div>
  )
}

/** The default value row: enable switch + typed control, off removes the default. */
function DefaultValueRow({
  def,
  aria,
  t,
  onDefault,
}: {
  def: WorkflowGraphFieldDef
  aria: string
  t: (key: string, params?: Record<string, string | number>) => string
  onDefault(value: JsonValue | undefined): void
}): ReactNode {
  const enabled = def.default !== undefined
  return (
    <div className="flex flex-col gap-1.5" data-part="start-field-default">
      <label className="flex items-center gap-1.5">
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => {
            onDefault(checked ? defaultOfType(def.type) : undefined)
          }}
          aria-label={`${t('app.workflow.builder.start.default')} ${aria}`}
          data-part="start-default-switch"
          data-testid="start-default-switch"
          className="cursor-pointer"
        />
        <span className="text-[length:var(--fs-12)] text-[color:var(--text-2)]">
          {t('app.workflow.builder.start.default')}
        </span>
      </label>
      {enabled ? <DefaultControl def={def} aria={aria} t={t} onDefault={onDefault} /> : null}
    </div>
  )
}

/** The first default a type gets when the switch turns on. */
function defaultOfType(type: WorkflowGraphFieldDef['type']): JsonValue {
  if (type === 'boolean') return false
  if (type === 'array') return []
  if (type === 'object') return {}
  return ''
}

/** The typed control of an enabled default; empties write undefined. */
function DefaultControl({
  def,
  aria,
  t,
  onDefault,
}: {
  def: WorkflowGraphFieldDef
  aria: string
  t: (key: string, params?: Record<string, string | number>) => string
  onDefault(value: JsonValue | undefined): void
}): ReactNode {
  const label = `${t('app.workflow.builder.start.defaultValue')} ${aria}`
  const value = def.default
  if (def.type === 'text') {
    return (
      <CommittedTextarea
        aria-label={label}
        rows={2}
        value={typeof value === 'string' ? value : ''}
        onCommit={(next) => {
          onDefault(next === '' ? undefined : next)
        }}
      />
    )
  }
  if (def.type === 'boolean') {
    return (
      <label className="flex items-center gap-1.5">
        <Switch
          checked={value === true}
          onCheckedChange={(checked) => {
            onDefault(checked)
          }}
          aria-label={label}
          className="cursor-pointer"
        />
        <span className="text-[length:var(--fs-12)] text-[color:var(--text-2)]">
          {t('app.workflow.builder.inspector.enabled')}
        </span>
      </label>
    )
  }
  if (def.type === 'choice') {
    return (
      <select
        aria-label={label}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => {
          onDefault(event.target.value === '' ? undefined : event.target.value)
        }}
        className={`${CONTROL_CLASS} cursor-pointer`}
      >
        <option value="">{t('app.workflow.builder.inspector.choose')}</option>
        {(def.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label === '' ? option.value : option.label}
          </option>
        ))}
      </select>
    )
  }
  if (def.type === 'array' || def.type === 'object') {
    return <JsonEditor ariaLabel={label} value={value} expect={def.type === 'array' ? 'array' : 'object'} rows={3} onWrite={onDefault} />
  }
  if (def.type === 'number') {
    return (
      <CommittedInput
        aria-label={label}
        value={typeof value === 'number' ? String(value) : ''}
        onCommit={(text) => {
          const trimmed = text.trim()
          if (trimmed === '') onDefault(undefined)
          else if (Number.isFinite(Number(trimmed))) onDefault(Number(trimmed))
        }}
      />
    )
  }
  return (
    <CommittedInput
      aria-label={label}
      value={typeof value === 'string' ? value : ''}
      onCommit={(next) => {
        onDefault(next === '' ? undefined : next)
      }}
    />
  )
}
