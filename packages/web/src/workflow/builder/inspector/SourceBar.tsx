/*
 * The three-state source bar of one input (card E3 item 6): Manual |
 * Reference | Expression, the active state derived from the stored value by
 * `inputSourceOf`. The user can always override the derived state by
 * clicking another one — Manual shows an empty control, Expression the raw
 * text. A stored reference renders as a chip with its human label, a swap
 * icon (opens the variable picker) and an X that clears; an unresolved
 * reference draws a red line under the input.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { JsonValue } from '@infinia/v2-protocol'

import type { CatalogTool, VariableRow } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'
import { inputSourceOf } from '../model.js'

import { ERROR_CLASS } from './draft.js'
import { isLocalizedText } from './fields.js'
import { referenceProblem, type ReferenceProblem } from './references.js'
import { nodeTitleOf } from './variableRows.js'
import { VariableTree } from './VariableTree.js'

/** A field value as stored: any JSON value or nothing at all. */
export type JsonLike = JsonValue | undefined

export type SourceMode = 'manual' | 'reference' | 'expression'

export interface SourceBarProps {
  value: JsonLike
  /** The effective mode (derived from the value, possibly overridden). */
  mode: SourceMode
  /** Clicking Manual / Expression overrides the derived state. */
  onSegment(next: SourceMode): void
  expectedType: string
  doc: EditorDocumentData
  catalog: readonly CatalogTool[]
  rows: readonly VariableRow[]
  onWrite(value: JsonLike): void
  /** Focus and centre the node a picked reference points at (contracts). */
  onFocusNode(nodeId: string): void
}

const SEGMENT_CLASS =
  'cursor-pointer rounded-[var(--r-sm)] border px-2 py-0.5 text-[length:var(--fs-12)] transition-colors ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

function segments(t: (key: string) => string): { key: SourceMode; label: string }[] {
  return [
    { key: 'manual', label: t('app.workflow.builder.inspector.source.manual') },
    { key: 'reference', label: t('app.workflow.builder.inspector.source.reference') },
    { key: 'expression', label: t('app.workflow.builder.inspector.source.expression') },
  ]
}

/** The chip label of a reference: 「Node title · Output · field」/「Workflow inputs · field」. */
export function referenceLabel(reference: string, doc: EditorDocumentData, t: (key: string) => string): string {
  const body = reference.replace(/^\{\{/, '').replace(/\}\}$/, '').trim()
  if (body.startsWith('input.')) {
    const field = body.slice('input.'.length)
    const start = doc.graph.nodes.find((node) => node.type === 'start')
    const def = start !== undefined && start.type === 'start' ? start.inputs.find((entry) => entry.id === field) : undefined
    const title = def !== undefined && def.label !== '' ? def.label : field
    return `${t('app.workflow.builder.vars.inputs')} · ${title}`
  }
  const outputMatch = /^nodes\.([a-z][a-z0-9-]*)\.output(?:\.([a-z0-9_]+))?$/i.exec(body)
  if (outputMatch !== null) {
    const nodeId = outputMatch[1] ?? ''
    const parts = [nodeTitleOf(doc, nodeId), t('app.workflow.builder.inspector.upstream.output')]
    if (outputMatch[2] !== undefined) parts.push(outputMatch[2])
    return parts.join(' · ')
  }
  return reference
}

export function SourceBar({ value, mode, onSegment, expectedType, doc, catalog, rows, onWrite, onFocusNode }: SourceBarProps): ReactNode {
  const { t } = useTranslation()
  const [treeOpen, setTreeOpen] = useState(false)
  const source = inputSourceOf(value)
  const derived: SourceMode = source.mode
  const problem: ReferenceProblem | null =
    derived === 'reference' && source.reference !== undefined ? referenceProblem(source.reference, doc, catalog) : null

  const pick = (reference: string): void => {
    setTreeOpen(false)
    onWrite(reference)
    const target = /^nodes\.([a-z][a-z0-9-]*)\./i.exec(reference.replace(/^\{\{/, '').replace(/\}\}$/, ''))
    if (target !== null) onFocusNode(target[1] ?? '')
  }

  return (
    <div data-part="source-bar">
      <div role="radiogroup" aria-label={t('app.workflow.builder.inspector.source.label')} className="flex gap-1">
        {segments(t).map(({ key, label }) => {
          const active = key === mode
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={active}
              data-part={`source-${key}`}
              data-testid={`source-${key}`}
              onClick={() => {
                if (key === 'reference') {
                  setTreeOpen((open) => !open)
                  return
                }
                setTreeOpen(false)
                onSegment(key)
              }}
              className={
                SEGMENT_CLASS +
                (active
                  ? ' border-[color:var(--border-strong)] bg-[color:var(--bg-muted)] font-medium text-[color:var(--text)]'
                  : ' border-[color:var(--border)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]')
              }
            >
              {label}
            </button>
          )
        })}
      </div>

      {derived === 'reference' && source.reference !== undefined ? (
        <div className="mt-1 flex items-center gap-1" data-part="reference-chip-row">
          <span
            data-part="reference-chip"
            data-testid="reference-chip"
            data-reference={source.reference}
            className="min-w-0 flex-1 truncate rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg-muted)] px-1.5 py-0.5 text-[length:var(--fs-12)] text-[color:var(--text)]"
          >
            {referenceLabel(source.reference, doc, (key) => (isLocalizedText(key) ? t(key) : key))}
          </span>
          <button
            type="button"
            aria-label={t('app.workflow.builder.inspector.reference.swap')}
            data-part="reference-swap"
            data-testid="reference-swap"
            onClick={() => {
              setTreeOpen((open) => !open)
            }}
            className="h-6 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]"
          >
            ⇄
          </button>
          <button
            type="button"
            aria-label={t('app.workflow.builder.inspector.reference.clear')}
            data-part="reference-clear"
            data-testid="reference-clear"
            onClick={() => {
              onWrite(undefined)
            }}
            className="h-6 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]"
          >
            ✕
          </button>
        </div>
      ) : null}

      {problem !== null ? (
        <p role="alert" data-part="reference-problem" data-testid="reference-problem" className={ERROR_CLASS}>
          {t(problem === 'nodeMissing' ? 'app.workflow.builder.inspector.refMissingNode' : 'app.workflow.builder.inspector.refMissingField')}
        </p>
      ) : null}

      {treeOpen ? (
        <VariableTree
          rows={rows}
          expectedType={expectedType}
          onPick={pick}
        />
      ) : null}
    </div>
  )
}

/** Clicking Expression reveals the raw text: a reference loses its braces. */
export function rawExpressionText(value: JsonLike, reference: string | undefined): JsonLike {
  if (reference !== undefined) return reference.replace(/^\{\{/, '').replace(/\}\}$/, '')
  return typeof value === 'string' ? value : undefined
}
