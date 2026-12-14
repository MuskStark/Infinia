/*
 * Turn failure card (card U9; specs/web R98; restyled by card U-C to Cherry
 * Studio's blocks/ErrorBlock.tsx:329-402 — AGPL-3.0 read-only reference,
 * structure only): an 8px-rounded, transparent card with a 3px left stripe
 * in the danger colour, a warning triangle + 13px medium title, the muted
 * detail line clamped to three lines at a 23px indent, and a 详情 label
 * with a 14px right chevron at the card's right edge. The WHOLE card is the
 * button that folds open the full message and code (Cherry's onClick card;
 * the alert semantics ride an inner wrapper so the button stays clean).
 * The detail line renders the server's developer message verbatim (same
 * policy as the expanded ledger row, specs/web R11); the frame shows the
 * card only when the view folded a turn.failed for ITS turn (client view
 * `turnErrors`, R98) — a later turn never re-marks an earlier frame.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AlertTriangleIcon, ChevronRightIcon } from './icons.js'

export interface ErrorBlockProps {
  /** The folded `turn.failed` payload of the frame's own turn. */
  error: { code: string; message: string }
}

export function ErrorBlock({ error }: ErrorBlockProps): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <button
      type="button"
      data-part="error-card"
      aria-expanded={open}
      onClick={() => {
        setOpen((value) => !value)
      }}
      className={
        'my-2 ml-10 block w-[calc(100%-2.5rem)] cursor-pointer rounded-[var(--r-sm)] border ' +
        'border-[color:var(--border)] border-l-[3px] border-l-[color:var(--danger)] bg-transparent ' +
        'px-3.5 py-3 text-left text-[length:var(--fs-13)] transition-all duration-200 ' +
        'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
      }
    >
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
          className="inline-flex items-center gap-0.5 text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]"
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
    </button>
  )
}
