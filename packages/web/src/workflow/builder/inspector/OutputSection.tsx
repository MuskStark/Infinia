/*
 * The output configuration section (card E3 item 7): the fields downstream
 * nodes can reference — an AI generation node's `text` (+ `data` with a
 * response schema), a tool's catalog output schema, else the no-output note.
 * Each row carries a copy button for `{{nodes.<id>.output.<field>}}`; the
 * last run's output renders as a bounded pre with Copy JSON; the footer
 * counts downstream nodes.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkflowGraphNode } from '@infinia/v2-protocol'

import type { CatalogTool, NodeRunState } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'
import { downstreamCountOf } from './references.js'

import { useCopy } from './clipboard.js'
import { outputFieldsOf } from './fields.js'
import { TypeDot, valueTextOf } from './FieldBlock.js'

export interface OutputSectionProps {
  nodeId: string
  node: WorkflowGraphNode
  doc: EditorDocumentData
  catalog: readonly CatalogTool[]
  runState: NodeRunState | undefined
}

export function OutputSection({ nodeId, node, doc, catalog, runState }: OutputSectionProps): ReactNode {
  const { t } = useTranslation()
  const copy = useCopy()
  const outputs = outputFieldsOf(node, catalog)
  const downstream = downstreamCountOf(doc.graph, nodeId)
  const lastRun = runState?.output
  return (
    <section data-part="output-section" data-testid="output-section" className="flex flex-col gap-1.5">
      <p className="text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]">
        {t('app.workflow.builder.inspector.outputs')}
      </p>
      {outputs.length === 0 ? (
        <p className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.workflow.builder.inspector.outputs.none')}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {outputs.map((output) => {
            const reference = `{{nodes.${nodeId}.output.${output.name}}}`
            return (
              <li
                key={output.name}
                data-part="output-row"
                data-output={output.name}
                className="flex items-center gap-1.5 rounded-[var(--r-sm)] border border-[color:var(--border)] px-1.5 py-1"
              >
                <TypeDot type={output.type} />
                <span className="text-[length:var(--fs-12)] font-medium text-[color:var(--text)]">{output.name}</span>
                <span className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                  {t(`app.workflow.builder.type.${output.type}`)}
                </span>
                <span className="min-w-0 flex-1 truncate font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                  {reference}
                </span>
                <button
                  type="button"
                  aria-label={`${t('app.workflow.builder.inspector.outputs.copy')} ${output.name}`}
                  data-part="output-copy"
                  onClick={() => {
                    copy(reference)
                  }}
                  className="h-6 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]"
                >
                  {t('app.workflow.builder.inspector.outputs.copy')}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {lastRun !== undefined ? (
        <div data-part="last-run" className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
              {t('app.workflow.builder.inspector.outputs.lastRun')}
            </span>
            <button
              type="button"
              data-part="copy-run-json"
              onClick={() => {
                copy(lastRun)
              }}
              className="h-6 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]"
            >
              {t('app.workflow.builder.inspector.outputs.copyJson')}
            </button>
          </div>
          <pre
            data-testid="last-run-output"
            className="max-h-[120px] overflow-auto rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg-muted)] p-1.5 font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text)]"
          >
            {valueTextOf(lastRun)}
          </pre>
        </div>
      ) : null}
      <p className="text-[length:var(--fs-12)] text-[color:var(--text-3)]" data-part="downstream-count" data-testid="downstream-count">
        {downstream === 0
          ? t('app.workflow.builder.inspector.outputs.notConnected')
          : t('app.workflow.builder.inspector.outputs.connected', { n: downstream })}
      </p>
    </section>
  )
}
