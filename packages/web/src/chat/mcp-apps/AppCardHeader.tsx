/*
 * The App card's header row (card R6.7 §2): the owning server's name, the
 * call-log toggle and the close button (R25 — closing releases the slot).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface AppCardHeaderProps {
  readonly serverName: string
  readonly logOpen: boolean
  onToggleLog: () => void
  onClose: () => void
}

export function AppCardHeader({ serverName, logOpen, onToggleLog, onClose }: AppCardHeaderProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="mcp-app-header" className="flex items-center gap-2">
      <span data-part="mcp-app-server" className="min-w-0 flex-1 truncate font-medium text-[color:var(--text-2)]">
        {serverName}
      </span>
      <button
        type="button"
        data-part="mcp-app-call-log-toggle"
        aria-expanded={logOpen}
        className="cursor-pointer rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 py-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]"
        onClick={onToggleLog}
      >
        {t('app.chat.mcpApps.callLog')}
      </button>
      <button
        type="button"
        data-part="mcp-app-close"
        aria-label={t('app.chat.mcpApps.close')}
        title={t('app.chat.mcpApps.close')}
        className="cursor-pointer rounded-full border-0 bg-transparent px-1.5 py-0.5 text-[length:var(--fs-13)] leading-none text-[color:var(--text-3)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]"
        onClick={onClose}
      >
        ✕
      </button>
    </div>
  )
}
