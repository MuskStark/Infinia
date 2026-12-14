/*
 * The App card's transient status blocks (card R6.7 §2): the loading line
 * while the resource is read, and the failure line with a retry button (R28 —
 * retry re-reads the resource, never the tool call).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface AppCardStatusProps {
  readonly phase: 'opening' | 'error'
  onRetry: () => void
}

export function AppCardStatus({ phase, onRetry }: AppCardStatusProps): ReactNode {
  const { t } = useTranslation()
  if (phase === 'opening') {
    return (
      <div data-part="mcp-app-loading" role="status" className="py-3 text-[color:var(--text-2)]">
        {t('app.chat.mcpApps.loading')}
      </div>
    )
  }
  return (
    <div data-part="mcp-app-error" role="alert" className="flex items-center gap-2 py-3 text-[color:var(--danger)]">
      <span>{t('app.chat.mcpApps.failed')}</span>
      <button
        type="button"
        data-part="mcp-app-retry"
        className="cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 py-1 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-subtle)]"
        onClick={onRetry}
      >
        {t('app.chat.mcpApps.retry')}
      </button>
    </div>
  )
}
