/*
 * Sticky note card (card E2): the note colour, no connection dots, the
 * note's text as body. Double-click puts it into inline text edit (the
 * stage sets `editingNoteId`); the commit lands as one history step.
 */
import type { NodeProps } from '@xyflow/react'
import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { NOTE_CARD_HEIGHT, type CanvasNode } from '../../canvas/adapter.js'
import { useCanvasEnv } from './context.js'
import { CardChrome } from './CardChrome.js'
import { NoteIcon } from './icons.js'
import { nodeColorOf } from '../nodeColor.js'

export function NoteCard({ id, data, selected }: NodeProps<CanvasNode>): ReactNode {
  const { t } = useTranslation()
  const env = useCanvasEnv()
  const node = data.node
  if (node.type !== 'note') return null
  const editing = env.editingNoteId === id
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  if (editing) {
    return (
      <div
        data-part="builder-note-edit"
        className="relative flex h-full w-full flex-col p-2"
        style={{ borderRadius: 8, background: `${nodeColorOf(node, env.catalog)}26`, border: '1px solid var(--accent)' }}
      >
        <textarea
          ref={inputRef}
          data-part="builder-note-input"
          autoFocus
          defaultValue={node.text}
          placeholder={t('app.workflow.builder.note.placeholder')}
          className="min-h-0 w-full flex-1 resize-none bg-transparent text-[length:var(--fs-13)] leading-5 text-[color:var(--text)] outline-none"
          onBlur={(event) => {
            env.onCommitNote(id, event.target.value)
          }}
        />
      </div>
    )
  }

  return (
    <CardChrome
      nodeId={id}
      kind="note"
      colour={nodeColorOf(node, env.catalog)}
      selected={selected === true}
      height={NOTE_CARD_HEIGHT}
      icon={<NoteIcon />}
      title={node.label !== undefined && node.label !== '' ? node.label : t('app.workflow.builder.kind.note')}
      subtitle={node.text}
      missingCount={0}
    />
  )
}
