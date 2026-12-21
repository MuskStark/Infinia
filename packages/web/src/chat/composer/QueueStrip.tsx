/*
 * Queue strip (card F2.13; card U-D realigns the rows to Cherry Studio's
 * QueuedFollowupsDock — composer/QueuedFollowupsDock.tsx, AGPL-3.0 read-only
 * reference, measurements only): the queued-turn rows stacked above the
 * composer while a turn is running. One row per `SessionView.queue` entry —
 * the `#position` badge, a truncated summary of the queued text, and the
 * three actions of S-15 R10 as hover-revealed icon buttons: edit (inline
 * input → PATCH …/queue/:turnId), drop (DELETE …/queue/:turnId) and
 * insert-now (POST …/queue/:turnId/steer). Actions stay visible while the
 * row is focused and on the row that runs next (the first queued turn).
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

import { ArrowUpIcon, EditPenIcon } from '../messages/icons.js'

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

// Card U-D (Cherry QueuedFollowupsDock rows): 12px radius on the muted
// ground, 8px×6px padding, no border; the action group reveals on row hover.
// Card V-B (Cherry QueuedFollowupsDock.tsx:74-83, `bg-muted/40`): the ground
// is the muted tint at 40% strength, and the preview clamps to two lines.
const CHIP_CLASS =
  'group flex items-center gap-1.5 rounded-[12px] ' +
  'bg-[color:color-mix(in_srgb,var(--bg-muted)_40%,transparent)] px-2 py-1.5'

// Card V-B (audit 3.5, contrast defect): the badge sat on the same muted
// colour as the chip — invisible. Its ground is --bg-subtle, distinct from
// the 40% tinted chip in both themes; size and typography unchanged.
const BADGE_CLASS =
  'inline-flex h-5 min-w-5 flex-none items-center justify-center rounded-[var(--r-pill)] ' +
  'bg-[color:var(--bg-subtle)] px-1.5 text-[length:var(--fs-12)] font-medium tabular-nums text-[color:var(--text-2)]'

const TEXT_CLASS = 'min-w-0 flex-1 line-clamp-2 text-[length:var(--fs-13)] text-[color:var(--text)]'

/**
 * The hover-revealed action group (jsdom has no hover, so tests pin the
 * classes): hidden until the row is hovered or focused, always shown on the
 * row that runs next via the `opacity-100` override.
 */
const ACTIONS_CLASS =
  'flex flex-none items-center gap-0.5 opacity-0 transition-opacity duration-150 ' +
  'group-hover:opacity-100 group-focus-within:opacity-100'

const ACTIONS_VISIBLE_CLASS = 'opacity-100'

const ICON_BUTTON_CLASS =
  'flex size-7 flex-none cursor-pointer items-center justify-center rounded-[var(--r-sm)] ' +
  'border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors ' +
  'hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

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

/** The remove × (Cherry QueuedFollowupsDock's X icon), drawn to our glyph convention. */
function XIcon({ className }: { className: string }): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}

function QueueChip({
  turn,
  displayText,
  isNextToRun,
  onEdit,
  onDrop,
  onSteer,
}: {
  turn: QueuedTurn
  displayText: string
  isNextToRun: boolean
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
    <div data-part="queue-chip" data-turn-id={turn.turnId} data-next={isNextToRun ? 'true' : 'false'} className={CHIP_CLASS}>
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
          {/* Card U-D (Cherry QueuedFollowupsDock): icon actions revealed on
              row hover — and always visible while focused or next to run. */}
          <div data-part="queue-actions" className={ACTIONS_CLASS + (isNextToRun ? ' ' + ACTIONS_VISIBLE_CLASS : '')}>
            <button
              type="button"
              data-part="queue-steer"
              aria-label={t('app.chat.queue.steer')}
              title={t('app.chat.queue.steer')}
              className={ICON_BUTTON_CLASS}
              onClick={() => onSteer(turn.turnId)}
            >
              <ArrowUpIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-part="queue-edit"
              aria-label={t('app.chat.queue.edit')}
              title={t('app.chat.queue.edit')}
              className={ICON_BUTTON_CLASS}
              onClick={startEdit}
            >
              <EditPenIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-part="queue-drop"
              aria-label={t('app.chat.queue.drop')}
              title={t('app.chat.queue.drop')}
              className={ICON_BUTTON_CLASS}
              onClick={() => onDrop(turn.turnId)}
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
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
  const nextTurnId = visible[0]?.turnId
  return (
    <div data-part="queue-strip" className={STRIP_CLASS} role="list" aria-label={t('app.chat.queue.strip.aria')}>
      {visible.map((turn) => (
        <QueueChip
          key={turn.turnId}
          turn={turn}
          displayText={editedTexts?.[turn.turnId] ?? turn.text}
          isNextToRun={turn.turnId === nextTurnId}
          onEdit={onEdit}
          onDrop={onDrop}
          onSteer={onSteer}
        />
      ))}
    </div>
  )
}
