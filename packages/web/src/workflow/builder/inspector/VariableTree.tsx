/*
 * The variable picker (card E3, `VariableTree.tsx`): searchable rows grouped
 * "Workflow inputs" then one group per upstream node; rows carry the type
 * colour, incompatible rows are greyed (with a native tooltip naming the
 * expected type) and refuse the click; a compatible click calls back with
 * the row's exact reference string.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { VariableRow } from '../contracts.js'

import { CONTROL_CLASS } from './draft.js'
import { isLocalizedText } from './fields.js'
import { typeColorOf, type FieldType } from './fieldTypes.js'

export interface VariableTreeProps {
  /** The unfiltered rows (groups with children) from variableRowsOf. */
  rows: readonly VariableRow[]
  /** The edited field's type; incompatible rows are greyed. */
  expectedType: string
  onPick(reference: string): void
}

/** Filtered-children view of a group; hides groups without matches. */
function searchRows(rows: readonly VariableRow[], query: string): VariableRow[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return [...rows]
  const result: VariableRow[] = []
  for (const group of rows) {
    if (group.title.toLowerCase().includes(needle)) {
      result.push(group)
      continue
    }
    const children = (group.children ?? []).filter(
      (row) => row.title.toLowerCase().includes(needle) || row.reference.toLowerCase().includes(needle),
    )
    if (children.length > 0) result.push({ ...group, children })
  }
  return result
}

function RowDot({ type }: { type: string }): ReactNode {
  return (
    <span
      aria-hidden
      className="inline-block size-2 shrink-0 rounded-full"
      style={{ backgroundColor: typeColorOf(type as FieldType) }}
    />
  )
}

export function VariableTree({ rows, expectedType, onPick }: VariableTreeProps): ReactNode {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const visible = searchRows(rows, query)
  const empty = rows.length === 0
  return (
    <div data-part="variable-tree" className="mt-1 rounded-[var(--r-md)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] p-1.5 shadow-[var(--shadow-sm)]">
      <input
        type="search"
        aria-label={t('app.workflow.builder.vars.search')}
        placeholder={t('app.workflow.builder.vars.search')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
        }}
        className={`${CONTROL_CLASS} mb-1`}
      />
      {empty ? (
        <p className="px-1 py-1.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.workflow.builder.vars.empty')}
        </p>
      ) : null}
      {visible.map((group, groupAt) => (
        <div key={`${group.title}-${String(groupAt)}`} data-part="variable-group">
          <p className="px-1 pt-1.5 pb-0.5 text-[length:var(--fs-12)] font-medium text-[color:var(--text-3)]">
            {isLocalizedText(group.title) ? t(group.title) : group.title}
          </p>
          <ul>
            {(group.children ?? []).map((row) => {
              const label = isLocalizedText(row.title) ? t(row.title) : row.title
              return (
                <li key={row.reference}>
                  <button
                    type="button"
                    data-part="variable-row"
                    data-reference={row.reference}
                    disabled={!row.compatible}
                    title={
                      row.compatible
                        ? undefined
                        : t('app.workflow.builder.vars.incompatible', { type: t(`app.workflow.builder.type.${expectedType}`) })
                    }
                    onClick={() => {
                      onPick(row.reference)
                    }}
                    className={
                      'flex w-full cursor-pointer items-center gap-1.5 rounded-[var(--r-sm)] px-1 py-1 text-left text-[length:var(--fs-12)] ' +
                      (row.compatible
                        ? 'text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]'
                        : 'cursor-not-allowed text-[color:var(--text-3)] opacity-60')
                    }
                  >
                    <RowDot type={row.type} />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <span className="min-w-0 shrink truncate font-[family-name:var(--mono)] text-[color:var(--text-3)]">
                      {row.reference}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      {!empty && visible.length === 0 ? (
        <p className="px-1 py-1.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.workflow.builder.vars.noMatch')}
        </p>
      ) : null}
    </div>
  )
}
