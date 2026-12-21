/*
 * The value editors of one input (card E3 item 6): the Manual control chosen
 * by the field's type (enum → select, boolean → switch, number → bounded
 * input, object → JSON textarea that refuses invalid JSON inline, array →
 * comma/newline textarea, long text → textarea, else a text input) and the
 * Expression editor (monospace textarea with a red flag per unknown
 * reference). Every commit is one change; the JSON textarea keeps the last
 * valid value and shows the error inline.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch } from '@infinia/v2-ui'
import type { JsonValue } from '@infinia/v2-protocol'

import type { CatalogTool, InputField } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'

import { CommittedInput, CommittedTextarea, CONTROL_CLASS, ERROR_CLASS } from './draft.js'
import { unknownReferencesIn } from './references.js'

export interface ManualEditorProps {
  field: InputField
  value: JsonValue | undefined
  /** Writes the typed value; undefined empties the control. */
  onWrite(value: JsonValue | undefined): void
  'aria-label': string
}

/** A text that looks like JSON parses as JSON; anything else stays a string. */
export function parseLoose(text: string): JsonValue {
  const trimmed = text.trim()
  if (trimmed === '') return ''
  const looksJson = /^[{["\d-]/.test(trimmed) || trimmed === 'true' || trimmed === 'false' || trimmed === 'null'
  if (!looksJson) return text
  try {
    return JSON.parse(trimmed) as JsonValue
  } catch {
    return text
  }
}

export function ManualValueEditor({ field, value, onWrite, 'aria-label': ariaLabel }: ManualEditorProps): ReactNode {
  const { t } = useTranslation()
  if (field.enum !== undefined && field.enum.length > 0) {
    const current = typeof value === 'string' && field.enum.some((option) => option.value === value) ? value : ''
    return (
      <select
        data-testid="committed-select"
        aria-label={ariaLabel}
        value={current}
        onChange={(event) => {
          onWrite(event.target.value)
        }}
        className={`${CONTROL_CLASS} cursor-pointer`}
      >
        {current === '' ? <option value="">{t('app.workflow.builder.inspector.choose')}</option> : null}
        {field.enum.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    )
  }
  if (field.type === 'boolean') {
    return (
      <label className="flex items-center gap-1.5">
        <Switch
          checked={value === true}
          onCheckedChange={(checked) => {
            onWrite(checked)
          }}
          aria-label={ariaLabel}
          data-part="manual-switch"
          className="cursor-pointer"
        />
        <span className="text-[length:var(--fs-12)] text-[color:var(--text-2)]">
          {t('app.workflow.builder.inspector.enabled')}
        </span>
      </label>
    )
  }
  if (field.type === 'number') {
    const bounded = field.min !== undefined && field.max !== undefined
    return (
      <CommittedInput
        aria-label={ariaLabel}
        value={typeof value === 'number' ? String(value) : ''}
        {...(bounded ? { placeholder: `${String(field.min)}–${String(field.max)}` } : {})}
        onCommit={(text) => {
          const trimmed = text.trim()
          if (trimmed === '') {
            onWrite(undefined)
            return
          }
          const parsed = Number(trimmed)
          if (Number.isFinite(parsed)) onWrite(parsed)
        }}
      />
    )
  }
  if (field.type === 'object') {
    return <JsonObjectEditor value={value} onWrite={onWrite} ariaLabel={ariaLabel} />
  }
  if (field.type === 'array') {
    const text = Array.isArray(value)
      ? value.map((item) => (typeof item === 'string' ? item : (JSON.stringify(item) ?? ''))).join(', ')
      : ''
    return (
      <CommittedTextarea
        aria-label={ariaLabel}
        value={text}
        rows={2}
        onCommit={(next) => {
          const items = next
            .split(/[\n,]/)
            .map((item) => item.trim())
            .filter((item) => item !== '')
            .map(parseLoose)
          onWrite(items.length === 0 ? undefined : items)
        }}
      />
    )
  }
  if (field.type === 'text' || isLongText(field)) {
    return (
      <CommittedTextarea
        aria-label={ariaLabel}
        value={typeof value === 'string' ? value : ''}
        rows={3}
        onCommit={(next) => {
          onWrite(next)
        }}
      />
    )
  }
  return (
    <CommittedInput
      aria-label={ariaLabel}
      value={typeof value === 'string' ? value : ''}
      onCommit={(next) => {
        if (field.type === 'any') onWrite(next === '' ? undefined : parseLoose(next))
        else onWrite(next)
      }}
    />
  )
}

/** The multiline heuristic: a long-text hint in the schema description. */
function isLongText(field: InputField): boolean {
  return /multi[- ]line|多行|long text|长文本/i.test(field.description)
}

/** The object editor: JSON textarea, parse on change, last valid value kept. */
function JsonObjectEditor(props: {
  value: JsonValue | undefined
  onWrite(value: JsonValue | undefined): void
  ariaLabel: string
}): ReactNode {
  return <JsonEditor {...props} expect="object" />
}

/**
 * The JSON textarea shared by object fields and start defaults: parses on
 * every change, keeps the last valid value, shows the error inline, and
 * checks the parsed shape against `expect`.
 */
export function JsonEditor({
  value,
  onWrite,
  ariaLabel,
  expect,
  rows = 4,
}: {
  value: JsonValue | undefined
  onWrite(value: JsonValue | undefined): void
  ariaLabel: string
  expect: 'object' | 'array'
  rows?: number
}): ReactNode {
  const { t } = useTranslation()
  const stored =
    expect === 'object'
      ? typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (JSON.stringify(value, null, 2) ?? '')
        : ''
      : Array.isArray(value)
        ? (JSON.stringify(value, null, 2) ?? '')
        : ''
  const [draft, setDraft] = useState(stored)
  const [error, setError] = useState(false)
  const lastSeenRef = useRef(stored)
  // The outer value moved (undo, node switch, external pick): replace the
  // draft — unless the draft itself parses to exactly that value (the write
  // of the user's own edit coming back).
  if (stored !== lastSeenRef.current) {
    let parsedDraft: string | null = null
    try {
      parsedDraft = JSON.stringify(JSON.parse(draft)) ?? null
    } catch {
      parsedDraft = null
    }
    if (parsedDraft !== stored) {
      setDraft(stored)
      setError(false)
    }
    lastSeenRef.current = stored
  }
  const accepts = (parsed: JsonValue): boolean =>
    expect === 'object'
      ? parsed !== null && !Array.isArray(parsed) && typeof parsed === 'object'
      : Array.isArray(parsed)
  return (
    <div>
      <textarea
        data-testid="json-textarea"
        aria-label={ariaLabel}
        aria-invalid={error}
        value={draft}
        rows={rows}
        onChange={(event) => {
          const text = event.target.value
          setDraft(text)
          try {
            const parsed = JSON.parse(text) as JsonValue
            if (!accepts(parsed)) throw new Error('wrong shape')
            setError(false)
            onWrite(parsed)
          } catch {
            setError(true)
          }
        }}
        className={`${CONTROL_CLASS} resize-y font-[family-name:var(--mono)]`}
      />
      {error ? (
        <p role="alert" className={ERROR_CLASS}>
          {t('app.workflow.builder.inspector.jsonInvalid')}
        </p>
      ) : null}
    </div>
  )
}

export interface ExpressionEditorProps {
  value: string
  doc: EditorDocumentData
  catalog: readonly CatalogTool[]
  onWrite(value: string): void
  'aria-label': string
}

/** The expression textarea with a red flag per unresolved reference. */
export function ExpressionEditor({ value, doc, catalog, onWrite, 'aria-label': ariaLabel }: ExpressionEditorProps): ReactNode {
  const { t } = useTranslation()
  const unknown = unknownReferencesIn(value, doc, catalog)
  return (
    <div data-part="expression-editor">
      <CommittedTextarea
        aria-label={ariaLabel}
        value={value}
        rows={3}
        monospace
        placeholder={t('app.workflow.builder.inspector.expression.placeholder', {
          nodeRef: '{{nodes.<id>.output.<field>}}',
          inputRef: '{{input.<name>}}',
        })}
        onCommit={onWrite}
      />
      <p className="mt-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
        {t('app.workflow.builder.inspector.expression.hint')}
      </p>
      {unknown.map((reference) => (
        <p key={reference} role="alert" data-part="expression-unknown" data-testid="expression-unknown" className={ERROR_CLASS}>
          {t('app.workflow.builder.inspector.expression.unknown', { reference })}
        </p>
      ))}
    </div>
  )
}
