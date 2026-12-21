/*
 * One input block of the settings body (card E3 item 6): title, a Required
 * chip when required, the type chip with the type colour, the schema
 * description, then the three-state source bar and the editor it selects.
 * Fields that cannot carry templates (numbers, JSON objects) render their
 * Manual control without the bar.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { JsonValue } from '@infinia/v2-protocol'

import type { CatalogTool, InputField, VariableRow } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'
import { inputSourceOf, TYPE_COLORS } from '../model.js'

import { isLocalizedText } from './fields.js'
import { typeColorOf } from './fieldTypes.js'
import { SourceBar, rawExpressionText, type JsonLike, type SourceMode } from './SourceBar.js'
import { ExpressionEditor, ManualValueEditor } from './valueEditors.js'

export interface FieldBlockProps {
  field: InputField
  value: JsonLike
  doc: EditorDocumentData
  catalog: readonly CatalogTool[]
  rows: readonly VariableRow[]
  /** The node kind decides whether the field may carry `{{…}}` templates. */
  templateCapable: boolean
  onWrite(value: JsonLike): void
  onFocusNode(nodeId: string): void
}

function Chip({ children, color, subtle }: { children: ReactNode; color?: string; subtle?: boolean }): ReactNode {
  return (
    <span
      className="rounded-full border px-1.5 py-px text-[length:var(--fs-12)] leading-4"
      style={
        color === undefined
          ? { borderColor: 'var(--border)', color: 'var(--text-3)' }
          : { borderColor: color, color }
      }
      data-part={subtle === true ? 'chip-subtle' : 'chip'}
    >
      {children}
    </span>
  )
}

export function FieldBlock({ field, value, doc, catalog, rows, templateCapable, onWrite, onFocusNode }: FieldBlockProps): ReactNode {
  const { t } = useTranslation()
  const derived = inputSourceOf(value).mode
  // The user can always override the derived state (card item 6): Manual
  // shows an empty control, Expression the raw text — even when the stored
  // value itself would derive differently. The override falls away once the
  // stored value derives differently again (undo, a picked reference).
  const [override, setOverride] = useState<SourceMode | null>(null)
  const lastDerivedRef = useRef(derived)
  if (derived !== lastDerivedRef.current) {
    lastDerivedRef.current = derived
    if (override !== null) setOverride(null)
  }
  const mode: SourceMode = templateCapable ? (override ?? derived) : 'manual'
  const ariaLabel = isLocalizedText(field.title) ? t(field.title) : field.title
  const typeColor = typeColorOf(field.type)
  return (
    <div data-part="field-block" data-field={field.name} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">{ariaLabel}</span>
        {field.required ? <Chip color="var(--danger)">{t('app.workflow.builder.inspector.required')}</Chip> : null}
        <Chip color={typeColor}>
          {t(`app.workflow.builder.type.${field.type}`)}
        </Chip>
      </div>
      {field.description !== '' ? (
        <p className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {isLocalizedText(field.description) ? t(field.description) : field.description}
        </p>
      ) : null}
      {templateCapable ? (
        <SourceBar
          value={value}
          mode={mode}
          onSegment={(next) => {
            setOverride(next)
            if (next === 'manual') {
              // Manual shows an empty control — a write only when the stored
              // value would otherwise stay visible.
              if (derived !== 'manual') onWrite(undefined)
              return
            }
            // Expression shows the raw text; a plain string is already that
            // raw text, so only references (braces stripped) and typed
            // values (emptied) need a write.
            if (derived !== 'expression') {
              const raw = rawExpressionText(value, inputSourceOf(value).reference)
              if (raw !== value) onWrite(raw)
            }
          }}
          expectedType={field.type}
          doc={doc}
          catalog={catalog}
          rows={rows}
          onWrite={onWrite}
          onFocusNode={onFocusNode}
        />
      ) : null}
      {mode === 'expression' && templateCapable ? (
        <ExpressionEditor
          value={typeof value === 'string' ? value : ''}
          doc={doc}
          catalog={catalog}
          onWrite={(next) => {
            onWrite(next)
          }}
          aria-label={`${ariaLabel} · ${t('app.workflow.builder.inspector.source.expression')}`}
        />
      ) : mode === 'reference' && templateCapable ? (
        // The chip carries the value; nothing else to edit until it is swapped.
        null
      ) : (
        <ManualValueEditor field={field} value={value} onWrite={onWrite} aria-label={`${ariaLabel}`} />
      )}
    </div>
  )
}

/** The type dot used by output rows and upstream rows (colour = type). */
export function TypeDot({ type }: { type: string }): ReactNode {
  const color = typeColorOf(type)
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
}

export function valueTextOf(value: JsonValue | undefined): string {
  if (value === undefined) return ''
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
}
