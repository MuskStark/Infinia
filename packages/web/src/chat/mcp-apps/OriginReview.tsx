/*
 * Origin review (specs/mcp R25/R26, E26, card R6.7 §2): an App that declares
 * external origins does not mount until the user has seen the list and
 * confirmed. The list is exact — the validated origins from the resource's
 * `_meta.ui.csp`.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface OriginReviewProps {
  readonly origins: readonly string[]
  onConfirm: () => void
}

export function OriginReview({ origins, onConfirm }: OriginReviewProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="mcp-app-origins" className="py-2">
      <p className="text-[color:var(--text-2)]">{t('app.chat.mcpApps.originsNotice')}</p>
      <ul className="my-1 list-disc pl-5 [font-family:var(--mono)] text-[length:var(--fs-12)]">
        {origins.map((origin) => (
          <li key={origin}>{origin}</li>
        ))}
      </ul>
      <button
        type="button"
        data-part="mcp-app-origins-confirm"
        className="cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3 py-1 font-semibold text-[color:var(--text-on-accent)] hover:brightness-95"
        onClick={onConfirm}
      >
        {t('app.chat.mcpApps.allow')}
      </button>
    </div>
  )
}
