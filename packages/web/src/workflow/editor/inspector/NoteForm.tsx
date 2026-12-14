/*
 * Note form (card W4, ui-workflow R18): the multi-line text; commits on blur
 * as one history step (R20).
 */
import type { WorkflowGraphNode } from '@infinia/v2-protocol'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { NodePatch } from '../../canvas/operations.js'

import { CommittedTextarea } from './draft.js'

export interface NoteFormProps {
  node: Extract<WorkflowGraphNode, { type: 'note' }>
  onCommit(patch: NodePatch): void
}

const LABEL_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

export function NoteForm({ node, onCommit }: NoteFormProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="inspector-note-form">
      <p className={LABEL_CLASS}>{t('app.workflow.editor.note.text')}</p>
      <CommittedTextarea
        className="mt-1 min-h-[96px] w-full resize-y rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] p-2 font-[family-name:var(--mono)] text-[length:var(--fs-13)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        aria-label={t('app.workflow.editor.note.text')}
        value={node.text}
        onCommit={(next) => {
          onCommit({ text: next })
        }}
      />
    </div>
  )
}
