/*
 * Turn failure card (card U9; specs/web R98; restyled by card U-C to Cherry
 * Studio's blocks/ErrorBlock.tsx:329-402 — AGPL-3.0 read-only reference,
 * structure only): an 8px-rounded, transparent card with a 3px left stripe
 * in the danger colour, a warning triangle + 13px medium title, the muted
 * detail line clamped to three lines at a 23px indent, and a 详情 label
 * with a 14px right chevron at the card's right edge. The detail line
 * renders the server's developer message verbatim (same policy as the
 * expanded ledger row, specs/web R11); the frame shows the card only when
 * the view folded a turn.failed for ITS turn (client view `turnErrors`, R98)
 * — a later turn never re-marks an earlier frame.
 *
 * Card W-C (specs/web R160 · E283; Cherry blocks/ErrorBlock.tsx:335-344):
 * the card root is the house `div[role="button"][tabindex="0"]` row pattern
 * (SessionRow's discipline — Enter/Space toggle the detail only when the
 * card itself is focused, `event.currentTarget !== event.target`), so the
 * hover dismiss can be a REAL button inside it (no button inside a button,
 * R158's same reasoning as the sidebar row). The dismiss button sits at the
 * card's top-right 8px corner, 22px square with a 14px X, hidden until the
 * card is hovered or the button focused, hover fills a translucent danger
 * tint with the red glyph; its click records ONLY the (session, turn) pair
 * in the in-memory dismiss store (dismissedErrors.ts, page-life memory) and
 * stops propagation — the card does not toggle. The store is read inside
 * this component, so a dismissed card stops rendering while the frame's
 * other rows stay.
 */
import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { dismissTurnError, useTurnErrorDismissed } from './dismissedErrors.js'
import { AlertTriangleIcon, ChevronRightIcon, CloseIcon } from './icons.js'

export interface ErrorBlockProps {
  /** The folded `turn.failed` payload of the frame's own turn. */
  error: { code: string; message: string }
  /** The owning session; '' (the MessageList default) makes dismissal a no-op. */
  sessionId?: string | undefined
  /** The failed turn's id; the dismiss key together with `sessionId`. */
  turnId?: string | undefined
}

export function ErrorBlock({ error, sessionId = '', turnId = '' }: ErrorBlockProps): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  // R160: the store hides the card; '' ids never match a dismissal.
  const dismissed = useTurnErrorDismissed(sessionId, turnId)
  if (dismissed) return null

  const toggle = (): void => {
    setOpen((value) => !value)
  }
  const onDismiss = (event: MouseEvent<HTMLButtonElement>): void => {
    // The dismiss is not a toggle: the click must not reach the card row.
    event.stopPropagation()
    dismissTurnError(sessionId, turnId)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    // SessionRow's guard: keys bubbling from inner controls (the dismiss
    // button) never toggle the detail — only the focused card itself does.
    if (event.currentTarget !== event.target) return
    event.preventDefault()
    toggle()
  }

  return (
    <div
      role="button"
      tabIndex={0}
      data-part="error-card"
      aria-expanded={open}
      onClick={toggle}
      onKeyDown={onKeyDown}
      className={
        'group relative my-2 ml-10 block w-[calc(100%-2.5rem)] cursor-pointer rounded-[var(--r-sm)] border ' +
        'border-[color:var(--border)] border-l-[3px] border-l-[color:var(--danger)] bg-transparent ' +
        'px-3.5 py-3 text-left text-[length:var(--fs-13)] transition-all duration-200 ' +
        'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
      }
    >
      {/* R160 (Cherry blocks/ErrorBlock.tsx:335-344): the hover dismiss — 22px
          square, 14px X, top-right 8px, hidden until the card hovers or the
          button focuses; hover fills a 12% danger tint and reddens the glyph. */}
      <button
        type="button"
        data-part="error-dismiss"
        aria-label={t('app.common.close')}
        title={t('app.common.close')}
        onClick={onDismiss}
        className={
          'absolute top-2 right-2 flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 ' +
          'text-[color:var(--text-3)] opacity-0 transition-opacity duration-150 motion-reduce:transition-none ' +
          'group-hover:opacity-100 focus-visible:opacity-100 focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
          'hover:bg-[color:color-mix(in_srgb,var(--danger)_12%,transparent)] hover:text-[color:var(--danger)]'
        }
      >
        <CloseIcon className="h-3.5 w-3.5" />
      </button>
      <div role="alert">
        <div className="mb-1.5 flex items-center gap-2">
          <AlertTriangleIcon className="h-[15px] w-[15px] flex-none text-[color:var(--danger)]" />
          <p
            data-part="error-title"
            className="m-0 pr-5 text-[length:var(--fs-13)] font-medium leading-[1.4] text-[color:var(--text)]"
          >
            {t('app.chat.error.title')}
          </p>
        </div>
        {error.message !== '' ? (
          <p
            data-part="error-summary"
            className="mb-0 ml-[23px] mt-0 line-clamp-3 break-words [overflow-wrap:anywhere] text-[length:var(--fs-12)] leading-normal text-[color:var(--text-3)]"
          >
            {error.message}
          </p>
        ) : null}
      </div>
      <div className="ml-[23px] mt-2.5 flex items-center justify-end">
        <span
          data-part="error-detail-toggle"
          // Card V-C (audit 1.7; Cherry blocks/ErrorBlock.tsx:397): the
          // 详情 label is a card-as-button group-hover tone over the static
          // muted colour.
          className="inline-flex items-center gap-0.5 text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)] group-hover:text-[color:var(--text)]"
        >
          {t('app.chat.error.detail')}
          <ChevronRightIcon className="h-3.5 w-3.5 flex-none" />
        </span>
      </div>
      {open ? (
        <div
          data-part="error-detail"
          className="mt-1 break-words border-t border-[color:var(--border)] pt-1.5 [font-family:var(--mono)] text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]"
        >
          {error.message}
          <span className="ml-2 opacity-70">{error.code}</span>
        </div>
      ) : null}
    </div>
  )
}
