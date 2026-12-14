/*
 * Note card (card W4, ui-workflow R16/R17): soft `--accent-soft` base, NO
 * handles, body shows the text's first two lines. A double click opens the
 * inline textarea (R17); the edit commits on blur as one history step (R20)
 * through the editor action context.
 */
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { NodeProps } from '@xyflow/react'

import type { CanvasNode } from '../../canvas/adapter.js'
import { nodeSummary } from '../../canvas/summary.js'

import { useEditorActions } from '../editorActions.js'
import { NodeCard } from './NodeCard.js'

export function NoteNode({ data, selected, id }: NodeProps<CanvasNode>): ReactNode {
  const { t } = useTranslation()
  const actions = useEditorActions()
  const node = data.node
  const summary = nodeSummary(node)
  if (node.type !== 'note' || summary.kind !== 'note') return null
  return (
    <NoteBody
      key={node.id}
      nodeId={id}
      text={node.text}
      summary={summary.lines}
      errorCount={data.errorCount}
      selected={selected === true}
      editing={actions.editingNoteId === id}
      onOpen={() => {
        actions.setEditingNoteId(id)
      }}
      onClose={(next) => {
        actions.setEditingNoteId(null)
        if (next !== node.text) actions.commitNote(id, next)
      }}
      placeholder={t('app.workflow.editor.note.placeholder')}
    />
  )
}

function NoteBody({
  nodeId,
  text,
  summary,
  errorCount,
  selected,
  editing,
  onOpen,
  onClose,
  placeholder,
}: {
  nodeId: string
  text: string
  summary: string[]
  errorCount: number
  selected: boolean
  editing: boolean
  onOpen(): void
  onClose(next: string): void
  placeholder: string
}): ReactNode {
  const [draft, setDraft] = useState(text)
  if (!editing && draft !== text) setDraft(text)
  const commit = (): void => {
    onClose(draft)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Escape closes without committing (the blur that follows is a no-op —
    // the draft resets from the document).
    if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(text)
      onClose(text)
    }
  }
  return (
    <NodeCard kind="note" nodeId={nodeId} body={editing ? '' : summary.join('\n') || placeholder} errorCount={errorCount} selected={selected}>
      {editing ? (
        <textarea
          data-part="editor-note-textarea"
          value={draft}
          placeholder={placeholder}
          autoFocus
          rows={3}
          onChange={(event) => {
            setDraft(event.target.value)
          }}
          onBlur={commit}
          onKeyDown={onKeyDown}
          className="nodrag nowheel mt-1 w-full resize-y rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] p-1.5 text-[length:var(--fs-12)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        />
      ) : null}
    </NodeCard>
  )
}
