/*
 * The upstream data section (card E3 item 8): for every upstream node
 * (transitively, cycle-safe) its inputs and outputs as rows, each with a
 * copy button — an input row copies the stored template text, an output row
 * copies its `{{nodes.<id>.output…}}` reference. Empty upstreams show the
 * "nothing connected" note.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkflowGraphNode } from '@infinia/v2-protocol'

import type { CatalogTool } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'

import { useCopy } from './clipboard.js'
import { outputFieldsOf } from './fields.js'
import { nodeTitleOf, upstreamIdsOf } from './variableRows.js'
import { TypeDot, valueTextOf } from './FieldBlock.js'

interface UpstreamRow {
  readonly label: string
  readonly kind: 'input' | 'output'
  readonly type: string
  /** What the copy button writes: the value text or the reference. */
  readonly copied: string
}

/** The input rows of one node: tool params, the llm prompt/system, the condition sides. */
function inputRowsOf(node: WorkflowGraphNode): UpstreamRow[] {
  const rows: UpstreamRow[] = []
  if (node.type === 'tool') {
    for (const [name, value] of Object.entries(node.params)) {
      rows.push({ label: `${name} = ${valueTextOf(value)}`, kind: 'input', type: 'any', copied: valueTextOf(value) })
    }
  }
  if (node.type === 'llm') {
    rows.push({ label: valueTextOf(node.prompt), kind: 'input', type: 'text', copied: node.prompt })
    if (node.system !== undefined) rows.push({ label: valueTextOf(node.system), kind: 'input', type: 'text', copied: node.system })
  }
  if (node.type === 'condition') {
    rows.push({ label: valueTextOf(node.expr.left), kind: 'input', type: 'any', copied: node.expr.left })
  }
  return rows
}

function outputRowsOf(node: WorkflowGraphNode, catalog: readonly CatalogTool[]): UpstreamRow[] {
  const rows: UpstreamRow[] = [
    { label: '{{nodes.ID.output}}', kind: 'output', type: 'any', copied: `{{nodes.${node.id}.output}}` },
  ]
  for (const output of outputFieldsOf(node, catalog)) {
    rows.push({
      label: `{{nodes.ID.output.${output.name}}}`,
      kind: 'output',
      type: output.type,
      copied: `{{nodes.${node.id}.output.${output.name}}}`,
    })
  }
  return rows
}

function RowView({ row, nodeId }: { row: UpstreamRow; nodeId: string }): ReactNode {
  const { t } = useTranslation()
  const copy = useCopy()
  const label = row.label.replaceAll('ID', nodeId)
  return (
    <li className="flex items-center gap-1.5" data-part="upstream-row" data-kind={row.kind}>
      <TypeDot type={row.type} />
      <span className="min-w-0 flex-1 truncate font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)]" title={label}>
        {label}
      </span>
      <span className="shrink-0 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
        {t(`app.workflow.builder.inspector.upstream.${row.kind}`)}
      </span>
      <button
        type="button"
        aria-label={`${t('app.workflow.builder.inspector.upstream.copy')} ${label}`}
        data-part="upstream-copy"
        onClick={() => {
          copy(row.copied)
        }}
        className="h-6 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]"
      >
        {t('app.workflow.builder.inspector.upstream.copy')}
      </button>
    </li>
  )
}

export function UpstreamSection({
  nodeId,
  doc,
  catalog,
}: {
  nodeId: string
  doc: EditorDocumentData
  catalog: readonly CatalogTool[]
}): ReactNode {
  const { t } = useTranslation()
  const ids = upstreamIdsOf(doc.graph, nodeId).sort((left, right) => nodeTitleOf(doc, left).localeCompare(nodeTitleOf(doc, right)))
  if (ids.length === 0) {
    return (
      <p className="text-[length:var(--fs-12)] text-[color:var(--text-3)]" data-part="upstream-empty">
        {t('app.workflow.builder.inspector.upstream.empty')}
      </p>
    )
  }
  return (
    <ul className="flex flex-col gap-2">
      {ids.map((id) => {
        const node = doc.graph.nodes.find((entry) => entry.id === id)
        if (node === undefined) return null
        return (
          <li key={id} data-part="upstream-group" data-node={id}>
            <p className="mb-1 text-[length:var(--fs-12)] font-medium text-[color:var(--text-2)]">
              {nodeTitleOf(doc, id)}
            </p>
            <ul className="flex flex-col gap-1">
              {inputRowsOf(node).map((row, at) => (
                <RowView key={`in-${String(at)}`} row={row} nodeId={id} />
              ))}
              {outputRowsOf(node, catalog).map((row) => (
                <RowView key={row.copied} row={row} nodeId={id} />
              ))}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}
