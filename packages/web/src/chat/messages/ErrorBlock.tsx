/*
 * Turn failure card (card U9; specs/web R98): the visual of the reference
 * screenshot's error block (the Cherry Studio reference screenshot (archived outside the repository))
 * — a bordered rounded card with a red warning triangle, a bold title, a
 * muted detail line and a right-aligned 详情 › toggle that folds open the
 * full message and code. The detail line renders the server's developer
 * message verbatim (same policy as the expanded ledger row, specs/web R11);
 * the frame shows the card only when the view folded a turn.failed for ITS
 * turn (client view `turnErrors`, R98) — a later turn never re-marks an
 * earlier frame.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AlertTriangleIcon } from './icons.js'

export interface ErrorBlockProps {
  /** The folded `turn.failed` payload of the frame's own turn. */
  error: { code: string; message: string }
}

export function ErrorBlock({ error }: ErrorBlockProps): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <section
      data-part="error-card"
      role="alert"
      className="mt-1 ml-10 rounded-[10px] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-4 py-3"
    >
      <div className="flex items-start gap-2">
        <AlertTriangleIcon className="mt-[1px] h-[15px] w-[15px] flex-none text-[color:var(--danger)]" />
        <div className="min-w-0 flex-1">
          <p
            data-part="error-title"
            className="m-0 text-[length:var(--fs-13)] font-semibold leading-5 text-[color:var(--text)]"
          >
            {t('app.chat.error.title')}
          </p>
          {error.message !== '' ? (
            <p
              data-part="error-summary"
              className="mb-0 mt-1 break-words text-[length:var(--fs-13)] leading-5 text-[color:var(--text-3)]"
            >
              {error.message}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-1 flex justify-end">
        <button
          type="button"
          data-part="error-detail-toggle"
          aria-expanded={open}
          onClick={() => {
            setOpen((value) => !value)
          }}
          className="cursor-pointer border-0 bg-transparent p-0 text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)] transition-colors hover:text-[color:var(--text-2)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        >
          {t('app.chat.error.detail')}
          <span aria-hidden="true" className={open ? 'ml-0.5 inline-block rotate-90' : 'ml-0.5 inline-block'}>
            ›
          </span>
        </button>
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
    </section>
  )
}
