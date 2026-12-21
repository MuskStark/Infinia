/*
 * The node settings panel body (card E3): header with title, kind chip and a
 * confirming delete; the intro; the unavailable-tool alert; the node name;
 * the input configuration with per-field blocks (FieldBlock) and the
 * condition's operator row; the output configuration; the collapsible
 * upstream data and Advanced sections. Renders only the body — the shell
 * (E2) owns the floating panel chrome and the close button. One committed
 * change is one history step (onPatch / onReplaceNode / onDelete).
 */
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDialog } from '@infinia/v2-ui'
import type { JsonValue, WorkflowGraphConditionOp, WorkflowGraphLlmNode, WorkflowGraphNode } from '@infinia/v2-protocol'

import type { CatalogTool, InputField, NodeInspectorProps, VariableRow } from '../contracts.js'
import { KIND_COLORS, categoryOf, missingRequiredCount } from '../model.js'

import { CommittedInput, CommittedTextarea, CONTROL_CLASS, LABEL_CLASS } from './draft.js'
import { fieldsOfNode, templateCapable as fieldTemplateCapable } from './fields.js'
import { AdvancedSection } from './AdvancedSection.js'
import { CollapsibleSection } from './CollapsibleSection.js'
import { FieldBlock } from './FieldBlock.js'
import { OutputSection } from './OutputSection.js'
import { UpstreamSection } from './UpstreamSection.js'
import { variableRowsOf } from './variableRows.js'

/** The condition operators in the localized order of the original. */
const CONDITION_OPS: readonly WorkflowGraphConditionOp[] = [
  'eq',
  'ne',
  'gt',
  'ge',
  'lt',
  'le',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'exists',
  'not_exists',
]

/** The ops that compare nothing: the right operand hides and is dropped. */
const RIGHTLESS_OPS: readonly WorkflowGraphConditionOp[] = ['exists', 'not_exists']

export default function NodeInspector({ ctx, doc, nodeId, runState, onPatch, onReplaceNode, onDelete, onFocusNode }: NodeInspectorProps): ReactNode {
  const { t } = useTranslation()
  const dialog = useDialog()
  const catalog = ctx.catalog
  const node = doc.graph.nodes.find((entry) => entry.id === nodeId)
  const rows = useMemo<VariableRow[]>(() => (node === undefined ? [] : variableRowsOf(doc, nodeId, catalog)), [doc, nodeId, catalog, node])

  if (node === undefined) return null

  const toolEntry: CatalogTool | undefined = node.type === 'tool' ? catalog.find((entry) => entry.name === node.tool) : undefined
  const defaultTitle = defaultTitleOf(node, toolEntry, t)
  const title = node.label !== undefined && node.label !== '' ? node.label : defaultTitle
  const kindColor = node.type === 'tool' ? KIND_COLORS[categoryOf(node.tool, catalog)] : KIND_COLORS[node.type]

  const remove = (): void => {
    void dialog
      .confirm({
        title: t('app.workflow.builder.inspector.delete.title'),
        message: t('app.workflow.builder.inspector.delete.message', { title }),
        confirmLabel: t('app.workflow.builder.inspector.delete.confirm'),
        cancelLabel: t('app.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (confirmed) onDelete(nodeId)
      })
  }

  const fields = fieldsOfNode(node, catalog)
  const mainFields = fields.filter((field) => !field.advanced)
  const missing = missingRequiredCount(node, catalog)

  const valueOf = (field: InputField): JsonValue | undefined => {
    if (node.type === 'tool') return node.params[field.name]
    if (node.type === 'llm') return node[field.name as 'prompt' | 'system' | 'temperature' | 'responseSchema']
    if (node.type === 'condition') return field.name === 'left' ? node.expr.left : node.expr.right
    return undefined
  }

  const writeField = (field: InputField, value: JsonValue | undefined): void => {
    if (node.type === 'tool') {
      const params: Record<string, JsonValue> = { ...node.params }
      if (value === undefined || value === '') delete params[field.name]
      else params[field.name] = value
      onPatch(nodeId, { params })
      return
    }
    if (node.type === 'llm') {
      // The llm fields live in the node itself; the patch cannot express them
      // (contracts) — the next node object is a JSON value by construction.
      onReplaceNode(nodeId, llmWithField(node, field.name, value) as JsonValue)
      return
    }
    if (node.type === 'condition') {
      const expr = { ...node.expr }
      if (field.name === 'left') {
        expr.left = typeof value === 'string' ? value : ''
      } else if (value === undefined || value === '') {
        const { right: _dropped, ...rest } = expr
        onPatch(nodeId, { expr: rest })
        return
      } else {
        expr.right = typeof value === 'string' ? value : ''
      }
      onPatch(nodeId, { expr })
    }
  }

  return (
    <div data-part="node-inspector" data-node-id={nodeId} className="flex flex-col gap-3">
      <div className="flex items-center gap-1.5" data-part="inspector-header">
        <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ backgroundColor: kindColor }} />
        <span className="min-w-0 flex-1 truncate text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">{title}</span>
        <span className="shrink-0 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t(`app.workflow.builder.inspector.kind.${node.type}`)}
        </span>
        <button
          type="button"
          aria-label={t('app.workflow.builder.inspector.delete.label')}
          data-part="node-delete"
          data-testid="node-delete"
          onClick={remove}
          className="h-6 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-1.5 text-[length:var(--fs-12)] text-[color:var(--danger)] hover:bg-[color:var(--danger-soft)]"
        >
          ✕
        </button>
      </div>

      {node.type === 'tool' && toolEntry === undefined ? (
        <p role="alert" data-part="tool-unavailable" data-testid="tool-unavailable" className="rounded-[var(--r-sm)] border border-[color:var(--danger)] bg-[color:var(--danger-soft)] px-2 py-1.5 text-[length:var(--fs-12)] text-[color:var(--danger)]">
          {t('app.workflow.builder.inspector.toolUnavailable')}
        </p>
      ) : null}

      <p className="text-[length:var(--fs-12)] text-[color:var(--text-3)]" data-part="inspector-intro">
        {introOf(node, toolEntry, t)}
      </p>

      <label className="block">
        <span className={LABEL_CLASS}>{t('app.workflow.builder.inspector.name')}</span>
        <CommittedInput
          className={`${CONTROL_CLASS} mt-0.5`}
          aria-label={t('app.workflow.builder.inspector.name')}
          placeholder={defaultTitle}
          value={node.label ?? ''}
          onCommit={(next) => {
            const label = next.trim()
            onPatch(nodeId, label === '' ? { label: '' } : { label })
          }}
        />
      </label>

      {mainFields.length > 0 ? (
        <section className="flex flex-col gap-2.5" data-part="input-configuration" data-testid="input-configuration">
          <div className="flex items-center gap-1.5">
            <p className="text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]">
              {t('app.workflow.builder.inspector.inputs')}
            </p>
            <span
              data-part="completion-chip"
              data-testid="completion-chip"
              className="rounded-full border px-1.5 py-px text-[length:var(--fs-12)] leading-4"
              style={missing === 0 ? { borderColor: 'var(--success)', color: 'var(--success)' } : { borderColor: 'var(--warning)', color: 'var(--warning)' }}
            >
              {missing === 0
                ? t('app.workflow.builder.inspector.inputs.ready')
                : t('app.workflow.builder.inspector.inputs.requiredCount', { n: missing })}
            </span>
          </div>
          {node.type === 'condition' ? (
            <ConditionBlocks
              fields={mainFields}
              node={node}
              doc={doc}
              catalog={catalog}
              rows={rows}
              onWrite={writeField}
              onPatch={onPatch}
              onFocusNode={onFocusNode}
            />
          ) : (
            mainFields.map((field) => (
              <FieldBlock
                key={field.name}
                field={field}
                value={valueOf(field)}
                doc={doc}
                catalog={catalog}
                rows={rows}
                templateCapable={fieldTemplateCapable(node, field)}
                onWrite={(value) => {
                  writeField(field, value)
                }}
                onFocusNode={onFocusNode}
              />
            ))
          )}
        </section>
      ) : null}

      {node.type === 'note' ? (
        <CommittedTextarea
          aria-label={t('app.workflow.builder.inspector.noteText')}
          value={node.text}
          rows={4}
          onCommit={(text) => {
            onPatch(nodeId, { text })
          }}
        />
      ) : null}

      {node.type === 'tool' || node.type === 'llm' ? (
        <OutputSection nodeId={nodeId} node={node} doc={doc} catalog={catalog} runState={runState} />
      ) : null}

      <CollapsibleSection title={t('app.workflow.builder.inspector.upstream')} testId="upstream-section">
        <UpstreamSection nodeId={nodeId} doc={doc} catalog={catalog} />
      </CollapsibleSection>

      {node.type === 'tool' || node.type === 'llm' ? (
        <CollapsibleSection title={t('app.workflow.builder.inspector.advanced')} testId="advanced-collapsible">
          <AdvancedSection
            node={node}
            doc={doc}
            catalog={catalog}
            rows={rows}
            onPatchTool={(patch) => {
              onPatch(nodeId, patch)
            }}
            onReplaceLlm={(next) => {
              onReplaceNode(nodeId, next as JsonValue)
            }}
            onFocusNode={onFocusNode}
          />
        </CollapsibleSection>
      ) : null}
    </div>
  )
}

/** The kind's default title: the catalog's display name of the tool, else the localized kind label. */
function defaultTitleOf(node: WorkflowGraphNode, toolEntry: CatalogTool | undefined, t: (key: string) => string): string {
  if (node.type === 'tool') return toolEntry?.title ?? node.tool
  return t(`app.workflow.builder.inspector.kind.${node.type}`)
}

function introOf(node: WorkflowGraphNode, toolEntry: CatalogTool | undefined, t: (key: string) => string): string {
  if (node.type === 'tool') return toolEntry?.description ?? ''
  if (node.type === 'llm') return t('app.workflow.builder.inspector.llm.intro')
  if (node.type === 'condition') return t('app.workflow.builder.inspector.condition.intro')
  if (node.type === 'note') return t('app.workflow.builder.inspector.note.intro')
  return t('app.workflow.builder.inspector.start.intro')
}

/** Builds the next llm node from the current one; never drops other fields. */
function llmWithField(node: WorkflowGraphLlmNode, name: string, value: JsonValue | undefined): WorkflowGraphLlmNode {
  if (name === 'prompt') return { ...node, prompt: typeof value === 'string' ? value : '' }
  if (name === 'system') {
    const { system: _dropped, ...rest } = node
    return typeof value === 'string' && value !== '' ? { ...rest, system: value } : (rest as WorkflowGraphLlmNode)
  }
  if (name === 'temperature') {
    const { temperature: _dropped, ...rest } = node
    return typeof value === 'number' ? { ...rest, temperature: value } : (rest as WorkflowGraphLlmNode)
  }
  const { responseSchema: _dropped, ...rest } = node
  return value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? ({ ...rest, responseSchema: value as WorkflowGraphLlmNode['responseSchema'] } as WorkflowGraphLlmNode)
    : (rest as WorkflowGraphLlmNode)
}

/** The condition's left block, the 12-operator select, then the right block. */
function ConditionBlocks({
  fields,
  node,
  doc,
  catalog,
  rows,
  onWrite,
  onPatch,
  onFocusNode,
}: {
  fields: readonly InputField[]
  node: Extract<WorkflowGraphNode, { type: 'condition' }>
  doc: NodeInspectorProps['doc']
  catalog: readonly CatalogTool[]
  rows: readonly VariableRow[]
  onWrite(field: InputField, value: JsonValue | undefined): void
  onPatch: NodeInspectorProps['onPatch']
  onFocusNode(nodeId: string): void
}): ReactNode {
  const { t } = useTranslation()
  const left = fields.find((field) => field.name === 'left')
  const right = fields.find((field) => field.name === 'right')
  const rightless = RIGHTLESS_OPS.includes(node.expr.op)
  return (
    <>
      {left !== undefined ? (
        <FieldBlock
          field={left}
          value={node.expr.left}
          doc={doc}
          catalog={catalog}
          rows={rows}
          templateCapable
          onWrite={(value) => {
            onWrite(left, value)
          }}
          onFocusNode={onFocusNode}
        />
      ) : null}
      <label className="block" data-part="operator-row">
        <span className={LABEL_CLASS}>{t('app.workflow.builder.inspector.condition.op')}</span>
        <select
          aria-label={t('app.workflow.builder.inspector.condition.op')}
          data-testid="operator-select"
          value={node.expr.op}
          onChange={(event) => {
            const op = event.target.value as WorkflowGraphConditionOp
            if (RIGHTLESS_OPS.includes(op)) {
              const { right: _dropped, ...rest } = node.expr
              onPatch(node.id, { expr: { ...rest, op } })
              return
            }
            onPatch(node.id, { expr: { ...node.expr, op } })
          }}
          className={`${CONTROL_CLASS} mt-0.5 cursor-pointer`}
        >
          {CONDITION_OPS.map((op) => (
            <option key={op} value={op}>
              {t(`app.workflow.builder.inspector.op.${op}`)}
            </option>
          ))}
        </select>
      </label>
      {!rightless && right !== undefined ? (
        <FieldBlock
          field={right}
          value={node.expr.right}
          doc={doc}
          catalog={catalog}
          rows={rows}
          templateCapable
          onWrite={(value) => {
            onWrite(right, value)
          }}
          onFocusNode={onFocusNode}
        />
      ) : null}
    </>
  )
}
