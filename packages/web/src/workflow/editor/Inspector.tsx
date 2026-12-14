/*
 * The inspector pane (card W4, ui-workflow R18/R19): 320px, left border.
 * A selected node renders its kind's form (start fields / tool / condition /
 * note) with the node's own validation problems on top; nothing selected
 * renders the workflow name (read-only), the editable description and the
 * graph-wide problem list — clicking a row selects and centers the node (E20).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { EditorDocumentData } from '../canvas/document.js'
import type { NodePatch } from '../canvas/operations.js'

import type { WorkflowValidationState } from './useWorkflowValidation.js'
import type { ToolCatalogEntry } from './useToolCatalog.js'
import { upstreamRefsOf } from './upstream.js'
import { ConditionForm } from './inspector/ConditionForm.js'
import { NoteForm } from './inspector/NoteForm.js'
import { StartForm } from './inspector/StartForm.js'
import { ToolForm } from './inspector/ToolForm.js'
import { CommittedTextarea } from './inspector/draft.js'

export interface InspectorProps {
  doc: EditorDocumentData
  validation: WorkflowValidationState
  /** The selected node ids (first one drives the form, R18). */
  selectedIds: string[]
  catalog: ToolCatalogEntry[]
  onFocusNode(id: string): void
  /** Applies a node patch to the first selected node (one history step). */
  onNodePatch(id: string, patch: NodePatch): void
  /** Applies a document-level change (description) — one history step. */
  onApplyDoc(next: EditorDocumentData): void
}

const PANE_CLASS = 'flex h-full w-[320px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[color:var(--border)] px-3 py-3'

const LABEL_CLASS = 'text-[length:var(--fs-12)] font-medium text-[color:var(--text-3)]'

const NAME_CLASS = 'text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]'

const PROBLEM_CLASS =
  'flex w-full cursor-pointer items-start gap-1.5 rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 py-1 ' +
  'text-left text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'

const DOT_CLASS = 'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--danger)]'

export function Inspector({
  doc,
  validation,
  selectedIds,
  catalog,
  onFocusNode,
  onNodePatch,
  onApplyDoc,
}: InspectorProps): ReactNode {
  const { t } = useTranslation()
  const selectedId = selectedIds[0]
  const node = selectedId === undefined ? undefined : doc.graph.nodes.find((entry) => entry.id === selectedId)
  const nodeProblems = selectedId === undefined ? [] : validation.errors.filter((issue) => issue.nodeId === selectedId)
  const upstream = node === undefined ? [] : upstreamRefsOf(doc, node.id)
  const gotoCandidates = doc.graph.nodes
    .filter((entry) => entry.type !== 'note' && entry.id !== node?.id)
    .map((entry) => entry.id)

  const commitPatch = (patch: NodePatch): void => {
    if (node === undefined) return
    onNodePatch(node.id, patch)
  }

  return (
    <aside data-part="editor-inspector" aria-label={t('app.workflow.editor.inspector.name')} className={PANE_CLASS}>
      {node === undefined ? (
        <UnselectedPane doc={doc} validation={validation} onFocusNode={onFocusNode} onApplyDoc={onApplyDoc} />
      ) : (
        <>
          <p className="font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-3)]">{node.id}</p>
          {nodeProblems.map((issue, index) => (
            <p key={`${issue.code}-${index}`} role="alert" className="text-[length:var(--fs-12)] text-[color:var(--danger)]">
              {issue.message === '' ? issue.code : issue.message}
            </p>
          ))}
          {node.type === 'start' ? <StartForm node={node} onCommit={commitPatch} /> : null}
          {node.type === 'tool' ? (
            <ToolForm node={node} upstream={upstream} catalog={catalog} gotoCandidates={gotoCandidates} onCommit={commitPatch} />
          ) : null}
          {node.type === 'condition' ? <ConditionForm node={node} upstream={upstream} onCommit={commitPatch} /> : null}
          {node.type === 'note' ? <NoteForm node={node} onCommit={commitPatch} /> : null}
        </>
      )}
    </aside>
  )
}

/** R18 未选中: name (read-only), editable description, the problem list. */
function UnselectedPane({
  doc,
  validation,
  onFocusNode,
  onApplyDoc,
}: {
  doc: EditorDocumentData
  validation: WorkflowValidationState
  onFocusNode(id: string): void
  onApplyDoc(next: EditorDocumentData): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <>
      <div data-part="inspector-workflow-name">
        <p className={LABEL_CLASS}>{t('app.workflow.editor.inspector.name')}</p>
        <p className={NAME_CLASS}>{doc.name}</p>
      </div>
      <div data-part="inspector-description">
        <p className={LABEL_CLASS}>{t('app.workflow.editor.inspector.description')}</p>
        <CommittedTextarea
          className="mt-1 min-h-[56px] w-full resize-y rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] p-2 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
          aria-label={t('app.workflow.editor.inspector.description')}
          placeholder={t('app.workflow.editor.inspector.descriptionPlaceholder')}
          rows={2}
          value={doc.description ?? ''}
          onCommit={(next) => {
            onApplyDoc({ ...doc, description: next })
          }}
        />
      </div>
      <div data-part="inspector-problems" className="min-h-0">
        <p className={LABEL_CLASS}>{t('app.workflow.editor.inspector.problems')}</p>
        {validation.errors.length === 0 ? (
          <p data-part="inspector-problems-ok" className="mt-1 px-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
            {t('app.workflow.editor.badge.ok')}
          </p>
        ) : (
          <ul className="mt-1 flex flex-col gap-0.5">
            {validation.errors.map((issue, index) => (
              <li key={`${issue.code}-${index}`}>
                <button
                  type="button"
                  data-part="inspector-problem-row"
                  data-node={issue.nodeId ?? ''}
                  onClick={() => {
                    if (issue.nodeId !== undefined) onFocusNode(issue.nodeId)
                  }}
                  className={PROBLEM_CLASS}
                >
                  <span className={DOT_CLASS} />
                  <span className="min-w-0 flex-1">
                    {t('app.workflow.editor.inspector.problemRow', {
                      node: issue.nodeId ?? '—',
                      message: issue.message === '' ? issue.code : issue.message,
                    })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
