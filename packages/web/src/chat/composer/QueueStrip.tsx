/*
 * Queue strip (card F2.13): the queued-turn chips stacked above the composer
 * while a turn is running. One chip per `SessionView.queue` entry — the
 * `#position` badge, a truncated summary of the queued text, and the three
 * actions of S-15 R10: edit (inline input → PATCH …/queue/:turnId), drop
 * (DELETE …/queue/:turnId) and insert-now (POST …/queue/:turnId/steer).
 *
 * Props-driven by design: the shell owns the API calls, the local hide-set
 * (steered/dropped chips disappear immediately because these routes emit no
 * events) and the local edit overrides (PATCH answers 200 but no event
 * refreshes the view's text). Editing is local state here; committing hands
 * the new text to the shell.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { QueuedTurn } from '@infinia/v2-client'

export interface QueueStripProps {
  /** Queued turns from the folded SessionView, in position order. */
  queue: readonly QueuedTurn[]
  /** Turn ids the shell hides locally (steered or dropped, no event yet). */
  hiddenTurnIds?: ReadonlySet<string> | undefined
  /** Per-turn display override for edited texts (PATCH fires no event). */
  editedTexts?: Readonly<Record<string, string>> | undefined
  onEdit(turnId: string, text: string): void
  onDrop(turnId: string): void
  onSteer(turnId: string): void
}

// R127 ② (E244): the strip sits inside the composer wrap, whose column is the
// only width cap — it spans that column's content and centres nothing itself.
const STRIP_CLASS = 'mb-1.5 flex w-full flex-col gap-1.5'

const CHIP_CLASS =
  'flex items-center gap-2 rounded-[var(--r-md)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] px-3 py-1.5 shadow-[var(--shadow-sm)]'

const BADGE_CLASS =
  'inline-flex h-5 min-w-5 flex-none items-center justify-center rounded-[var(--r-pill)] ' +
  'bg-[color:var(--bg-muted)] px-1.5 text-[length:var(--fs-12)] font-medium tabular-nums text-[color:var(--text-2)]'

const TEXT_CLASS = 'min-w-0 flex-1 truncate text-[length:var(--fs-13)] text-[color:var(--text)]'

const BUTTON_CLASS =
  'flex-none cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-2 py-0.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-subtle)] ' +
  'hover:text-[color:var(--text)]'

const PRIMARY_CLASS =
  'flex-none cursor-pointer rounded-[var(--r-sm)] border-0 bg-[color:var(--bg-inverse)] px-2 py-0.5 ' +
  'text-[length:var(--fs-12)] text-[color:var(--bg)] hover:opacity-90'

const INPUT_CLASS =
  'min-w-0 flex-1 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-2 py-0.5 text-[length:var(--fs-13)] text-[color:var(--text)] focus:outline-none'

function QueueChip({
  turn,
  displayText,
  onEdit,
  onDrop,
  onSteer,
}: {
  turn: QueuedTurn
  displayText: string
  onEdit(turnId: string, text: string): void
  onDrop(turnId: string): void
  onSteer(turnId: string): void
}): ReactNode {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(displayText)

  const startEdit = (): void => {
    setDraft(displayText)
    setEditing(true)
  }
  const commit = (): void => {
    const text = draft.trim()
    if (text === '') return
    setEditing(false)
    onEdit(turn.turnId, text)
  }

  return (
    <div data-part="queue-chip" data-turn-id={turn.turnId} className={CHIP_CLASS}>
      <span data-part="queue-position" className={BADGE_CLASS} aria-label={t('app.chat.queue.position', { position: turn.position })}>
        #{turn.position}
      </span>
      {editing ? (
        <>
          <input
            data-part="queue-edit-input"
            aria-label={t('app.chat.queue.edit.aria')}
            value={draft}
            autoFocus
            onChange={(event) => {
              setDraft(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commit()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                setEditing(false)
              }
            }}
            className={INPUT_CLASS}
          />
          <button type="button" data-part="queue-edit-save" className={PRIMARY_CLASS} onClick={commit}>
            {t('app.chat.queue.save')}
          </button>
          <button
            type="button"
            data-part="queue-edit-cancel"
            className={BUTTON_CLASS}
            onClick={() => {
              setEditing(false)
            }}
          >
            {t('app.chat.common.cancel')}
          </button>
        </>
      ) : (
        <>
          <span data-part="queue-summary" title={displayText} className={TEXT_CLASS}>
            {displayText}
          </span>
          <button type="button" data-part="queue-edit" className={BUTTON_CLASS} onClick={startEdit}>
            {t('app.chat.queue.edit')}
          </button>
          <button type="button" data-part="queue-drop" className={BUTTON_CLASS} onClick={() => onDrop(turn.turnId)}>
            {t('app.chat.queue.drop')}
          </button>
          <button type="button" data-part="queue-steer" className={PRIMARY_CLASS} onClick={() => onSteer(turn.turnId)}>
            {t('app.chat.queue.steer')}
          </button>
        </>
      )}
    </div>
  )
}

export function QueueStrip({
  queue,
  hiddenTurnIds,
  editedTexts,
  onEdit,
  onDrop,
  onSteer,
}: QueueStripProps): ReactNode {
  const { t } = useTranslation()
  const visible = queue.filter((turn) => hiddenTurnIds?.has(turn.turnId) !== true)
  if (visible.length === 0) return null
  return (
    <div data-part="queue-strip" className={STRIP_CLASS} role="list" aria-label={t('app.chat.queue.strip.aria')}>
      {visible.map((turn) => (
        <QueueChip
          key={turn.turnId}
          turn={turn}
          displayText={editedTexts?.[turn.turnId] ?? turn.text}
          onEdit={onEdit}
          onDrop={onDrop}
          onSteer={onSteer}
        />
      ))}
    </div>
  )
}
