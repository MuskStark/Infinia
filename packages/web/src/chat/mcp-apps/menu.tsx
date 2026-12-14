/*
 * The composer「工具」menu group (specs/mcp R35, card R6.7 §4): one entry per
 * (serverId, resourceUri) App on the enabled servers, labelled by server name
 * (the built-in excel server by its localized wizard name). Selecting an
 * entry opens the App without the model; nothing renders when the list is
 * empty. Presentation only — the launcher store is the caller's business.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const GROUP_LABEL_CLASS =
  'px-3 pb-1 pt-1.5 text-[length:var(--fs-12)] font-medium text-[color:var(--text-3)]'

const ITEM_CLASS =
  'flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3 py-1.5 text-left ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export interface McpAppMenuEntry {
  readonly serverId: string
  readonly resourceUri: string
  readonly label: string
  /** The owning server's display name (the tools page subline, R124 ③). */
  readonly serverName?: string
  /** The owning server's transport — drives the tools page icon tone (R124 ③). */
  readonly transport?: 'builtin' | 'stdio' | 'http' | 'sse'
  /** The owning server's total listed tools (the builtin subline count, R124 ③). */
  readonly toolCount?: number
}

export interface McpAppMenuGroupProps {
  readonly entries: readonly McpAppMenuEntry[]
  onOpenApp: (entry: { serverId: string; resourceUri: string }) => void
  /** Closes the surrounding menu after a pick. */
  onCloseMenu: () => void
}

export function McpAppMenuGroup({ entries, onOpenApp, onCloseMenu }: McpAppMenuGroupProps): ReactNode {
  const { t } = useTranslation()
  if (entries.length === 0) return null
  return (
    <>
      <div data-part="composer-more-apps-label" className={GROUP_LABEL_CLASS}>
        {t('app.chat.mcpApps.toolsMenu')}
      </div>
      {entries.map((entry) => (
        <button
          key={`${entry.serverId}:${entry.resourceUri}`}
          type="button"
          role="menuitem"
          data-part="composer-more-app"
          data-server-id={entry.serverId}
          data-resource-uri={entry.resourceUri}
          className={ITEM_CLASS}
          onClick={() => {
            onOpenApp({ serverId: entry.serverId, resourceUri: entry.resourceUri })
            onCloseMenu()
          }}
        >
          <span aria-hidden="true" className="w-4 text-center [font-family:var(--mono)]">▣</span>
          {entry.label}
        </button>
      ))}
    </>
  )
}
