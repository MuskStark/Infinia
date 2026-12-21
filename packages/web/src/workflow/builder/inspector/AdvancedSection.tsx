/*
 * The Advanced section of the node settings (card E3 item 9): the timeout in
 * ms (default 120000), the failure policy (Stop / Continue / Go to node… +
 * node select), and the kind-specific bodies — a tool's raw Arguments JSON
 * textarea, an AI generation node's advanced inputs (system, temperature,
 * responseSchema) written through onReplaceNode.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { JsonValue, WorkflowGraphOnFailure, WorkflowGraphToolNode, WorkflowGraphLlmNode } from '@infinia/v2-protocol'

import type { CatalogTool, InputField, VariableRow } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'

import { CommittedInput, CommittedTextarea, CONTROL_CLASS, ERROR_CLASS, LABEL_CLASS } from './draft.js'
import { FieldBlock } from './FieldBlock.js'

export interface AdvancedSectionProps {
  node: WorkflowGraphToolNode | WorkflowGraphLlmNode
  doc: EditorDocumentData
  catalog: readonly CatalogTool[]
  rows: readonly VariableRow[]
  onPatchTool(patch: {
    timeoutMs?: number
    onFailure?: WorkflowGraphOnFailure
    params?: Record<string, JsonValue>
  }): void
  /** Writes the next llm node object (fields the patch cannot express). */
  onReplaceLlm(next: WorkflowGraphLlmNode): void
  onFocusNode(nodeId: string): void
}

const FAILURE_CHOICES = ['stop', 'continue', 'goto'] as const

export function AdvancedSection({ node, doc, catalog, rows, onPatchTool, onReplaceLlm, onFocusNode }: AdvancedSectionProps): ReactNode {
  const { t } = useTranslation()
  const [argsError, setArgsError] = useState(false)
  const paramsJson = node.type === 'tool' ? (JSON.stringify(node.params, null, 2) ?? '') : ''
  const lastSeenRef = useRef(paramsJson)
  if (paramsJson !== lastSeenRef.current) {
    lastSeenRef.current = paramsJson
    setArgsError(false)
  }
  const gotoCandidates = doc.graph.nodes
    .filter((candidate) => candidate.id !== node.id && candidate.type !== 'note')
    .map((candidate) => candidate.id)
  const onFailure = node.onFailure
  const gotoOptions =
    typeof onFailure === 'object' && !gotoCandidates.includes(onFailure.goto) ? [onFailure.goto, ...gotoCandidates] : gotoCandidates

  const setTimeoutMs = (next: number | undefined): void => {
    if (node.type === 'tool') {
      const patch: { timeoutMs?: number } = {}
      if (next !== undefined) patch.timeoutMs = next
      onPatchTool(patch)
      return
    }
    const { timeoutMs: _drop, ...rest } = node
    onReplaceLlm(next === undefined ? (rest as WorkflowGraphLlmNode) : { ...rest, timeoutMs: next })
  }

  const setOnFailure = (next: WorkflowGraphOnFailure | undefined): void => {
    if (node.type === 'tool') {
      const patch: { onFailure?: WorkflowGraphOnFailure } = {}
      if (next !== undefined) patch.onFailure = next
      onPatchTool(patch)
      return
    }
    const { onFailure: _drop, ...rest } = node
    onReplaceLlm(next === undefined ? (rest as WorkflowGraphLlmNode) : ({ ...rest, onFailure: next } as WorkflowGraphLlmNode))
  }

  const commitArgs = (text: string): void => {
    try {
      const parsed = JSON.parse(text) as JsonValue
      if (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('not an object')
      setArgsError(false)
      if (node.type === 'tool') onPatchTool({ params: parsed as Record<string, JsonValue> })
    } catch {
      setArgsError(true)
    }
  }

  return (
    <div className="flex flex-col gap-3" data-part="advanced-section" data-testid="advanced-section">
      {node.type === 'llm' ? (
        <LlmAdvancedInputs node={node} doc={doc} catalog={catalog} rows={rows} onReplaceLlm={onReplaceLlm} onFocusNode={onFocusNode} />
      ) : null}

      <label className="block">
        <span className={LABEL_CLASS}>{t('app.workflow.builder.inspector.timeout')}</span>
        <CommittedInput
          className={`${CONTROL_CLASS} mt-0.5`}
          aria-label={t('app.workflow.builder.inspector.timeout')}
          placeholder={t('app.workflow.builder.inspector.timeoutDefault')}
          value={node.timeoutMs === undefined ? '' : String(node.timeoutMs)}
          onCommit={(text) => {
            const trimmed = text.trim()
            if (trimmed === '') {
              setTimeoutMs(undefined)
              return
            }
            const parsed = Number(trimmed)
            if (Number.isFinite(parsed) && parsed > 0) setTimeoutMs(parsed)
          }}
        />
      </label>

      <div>
        <p className={LABEL_CLASS}>{t('app.workflow.builder.inspector.onFailure')}</p>
        <div role="radiogroup" aria-label={t('app.workflow.builder.inspector.onFailure')} className="mt-0.5 flex gap-1">
          {FAILURE_CHOICES.map((choice) => {
            const active =
              choice === 'goto'
                ? typeof onFailure === 'object'
                : onFailure === choice || (choice === 'stop' && onFailure === undefined)
            return (
              <button
                key={choice}
                type="button"
                role="radio"
                aria-checked={active}
                data-part="failure-policy"
                data-policy={choice}
                onClick={() => {
                  if (choice === 'goto') {
                    const target = gotoCandidates[0]
                    if (target !== undefined) setOnFailure({ goto: target })
                    return
                  }
                  setOnFailure(choice)
                }}
                className={
                  'cursor-pointer rounded-[var(--r-sm)] border px-2 py-0.5 text-[length:var(--fs-12)] transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
                  (active
                    ? 'border-[color:var(--border-strong)] bg-[color:var(--bg-muted)] font-medium text-[color:var(--text)]'
                    : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]')
                }
              >
                {t(`app.workflow.builder.inspector.onFailure.${choice}`)}
              </button>
            )
          })}
        </div>
        {typeof onFailure === 'object' ? (
          <label className="mt-1.5 block">
            <span className={LABEL_CLASS}>{t('app.workflow.builder.inspector.gotoNode')}</span>
            <select
              aria-label={t('app.workflow.builder.inspector.gotoNode')}
              data-part="goto-select"
              value={onFailure.goto}
              onChange={(event) => {
                setOnFailure({ goto: event.target.value })
              }}
              className={`${CONTROL_CLASS} mt-0.5 cursor-pointer`}
            >
              {gotoOptions.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {candidate}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {node.type === 'tool' ? (
        <div>
          <p className={LABEL_CLASS}>{t('app.workflow.builder.inspector.argsJson')}</p>
          <CommittedTextarea
            aria-label={t('app.workflow.builder.inspector.argsJson')}
            value={paramsJson}
            rows={4}
            monospace
            onCommit={commitArgs}
          />
          {argsError ? (
            <p role="alert" data-part="args-error" className={ERROR_CLASS}>
              {t('app.workflow.builder.inspector.jsonInvalid')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** The AI generation node's advanced inputs: system, temperature, responseSchema. */
function LlmAdvancedInputs({
  node,
  doc,
  catalog,
  rows,
  onReplaceLlm,
  onFocusNode,
}: {
  node: WorkflowGraphLlmNode
  doc: EditorDocumentData
  catalog: readonly CatalogTool[]
  rows: readonly VariableRow[]
  onReplaceLlm(next: WorkflowGraphLlmNode): void
  onFocusNode(nodeId: string): void
}): ReactNode {
  const { t } = useTranslation()
  const fields: InputField[] = [
    { name: 'system', title: t('app.workflow.builder.inspector.field.system'), description: t('app.workflow.builder.inspector.fieldDesc.system'), required: false, type: 'text', advanced: true },
    { name: 'temperature', title: t('app.workflow.builder.inspector.field.temperature'), description: t('app.workflow.builder.inspector.fieldDesc.temperature'), required: false, type: 'number', advanced: true, min: 0, max: 2 },
    { name: 'responseSchema', title: t('app.workflow.builder.inspector.field.responseSchema'), description: t('app.workflow.builder.inspector.fieldDesc.responseSchema'), required: false, type: 'object', advanced: true },
  ]
  const write = (name: string, value: JsonValue | undefined): void => {
    if (name === 'system') {
      const { system: _drop, ...rest } = node
      onReplaceLlm(typeof value === 'string' && value !== '' ? { ...rest, system: value } : (rest as WorkflowGraphLlmNode))
      return
    }
    if (name === 'temperature') {
      const { temperature: _drop, ...rest } = node
      onReplaceLlm(typeof value === 'number' ? { ...rest, temperature: value } : (rest as WorkflowGraphLlmNode))
      return
    }
    const { responseSchema: _drop, ...rest } = node
    onReplaceLlm(
      value !== undefined && typeof value === 'object' && !Array.isArray(value)
        ? ({ ...rest, responseSchema: value as WorkflowGraphLlmNode['responseSchema'] } as WorkflowGraphLlmNode)
        : (rest as WorkflowGraphLlmNode),
    )
  }
  const valueOf = (name: string): JsonValue | undefined =>
    name === 'system' ? node.system : name === 'temperature' ? node.temperature : node.responseSchema
  return (
    <>
      {fields.map((field) => (
        <FieldBlock
          key={field.name}
          field={field}
          value={valueOf(field.name)}
          doc={doc}
          catalog={catalog}
          rows={rows}
          templateCapable={field.name === 'system'}
          onWrite={(value) => {
            write(field.name, value)
          }}
          onFocusNode={onFocusNode}
        />
      ))}
    </>
  )
}
