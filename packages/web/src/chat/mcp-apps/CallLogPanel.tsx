/*
 * The App card's collapsible call log (specs/mcp R28, card R6.7 §2): the
 * in-card record of the App-initiated calls made while the card is open —
 * tool name plus the outcome per attempt.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { AppCallRecord } from './bridge.js'

export interface CallLogPanelProps {
  readonly calls: readonly AppCallRecord[]
}

export function CallLogPanel({ calls }: CallLogPanelProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="mcp-app-call-log" className="mb-2 rounded-[var(--r-sm)] bg-[color:var(--bg-subtle)] px-2.5 py-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)]">
      {calls.length === 0 ? (
        <span data-part="mcp-app-call-log-empty">{t('app.chat.mcpApps.emptyCallLog')}</span>
      ) : (
        calls.map((entry, index) => (
          <div key={`${entry.at}:${index}`} data-part="mcp-app-call-log-entry" data-outcome={entry.outcome} className="flex gap-2">
            <span className="[font-family:var(--mono)]">{entry.tool}</span>
            <span>{entry.outcome}</span>
          </div>
        ))
      )}
    </div>
  )
}
