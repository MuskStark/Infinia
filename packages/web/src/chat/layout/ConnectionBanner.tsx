// The live connection banner 〔2026-12-13 补 · 代码审查〕: while the
// app-wide SSE pump is reconnecting, a non-blocking strip at the top of the
// chat column says so — a streaming message stuck mid-sentence used to look
// like the model stopped talking. It vanishes as soon as the pump is open
// again. Strictly read-only: pointer-events-none, so it never swallows a
// click aimed at the transcript behind it.
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useConnectionStatusStore } from '../session/connectionStatusStore.js'

export function ConnectionBanner(): ReactNode {
  const state = useConnectionStatusStore((store) => store.state)
  const { t } = useTranslation()
  if (state !== 'reconnecting') return null
  return (
    <div
      data-part="connection-banner"
      role="status"
      aria-live="polite"
      className="pointer-events-none sticky top-0 z-20 flex justify-center"
    >
      <span
        data-part="connection-banner-text"
        className="rounded-b-[var(--r-md)] border border-t-0 border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-3 py-1 text-[length:var(--fs-13)] text-[color:var(--text-2)] shadow-[var(--shadow-sm)]"
      >
        {t('app.chat.connection.reconnecting')}
      </span>
    </div>
  )
}
