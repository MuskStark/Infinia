import { useEffect, useReducer, useState, type ReactNode } from 'react'
import { useApp } from '@modelcontextprotocol/ext-apps/react'
import type { App } from '@modelcontextprotocol/ext-apps'
import { APP_INFO, createAppBridgeClient } from './bridge/real.js'
import { QrsyncBridgeProvider } from './bridge/react.js'
import { preparedOf } from './bridge/client.js'
import { dictionary } from './i18n.js'
import { Alert } from './ui/Icons.js'
import { SendTab } from './send/SendTab.js'
import { ReceiveTab } from './receive/ReceiveTab.js'
import type { PreparedView } from './types.js'

type Tab = 'send' | 'receive'

export function Root(): ReactNode {
  const [, force] = useReducer((count: number) => count + 1, 0)
  const [client] = useState(() => createAppBridgeClient(force))
  const { app, isConnected, error } = useApp({
    appInfo: APP_INFO,
    capabilities: {},
    onAppCreated: (instance: App) => {
      client.attach(instance)
    },
  })

  useEffect(() => {
    if (isConnected && app !== null) client.markConnected()
  }, [app, isConnected, client])

  // The palette switches on data-theme and defaults to light; the host sends no styles.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', client.theme)
    document.documentElement.lang = client.locale
  })

  const dict = dictionary(client.locale)
  const [tab, setTab] = useState<Tab>('send')

  // The card opened on a model `prepare`: the send tab starts from the recorded
  // transferId with the recorded parameters (S-07 R27; card initial replay).
  const recorded = client.initial ?? null
  const initial =
    recorded !== null && recorded.tool === 'prepare' && recorded.result !== null && recorded.result.ok
      ? replayOf(recorded.input, recorded.result.data)
      : null

  if (error !== null) {
    return (
      <main className="qs">
        <p className="qs-alert" role="alert">
          <Alert />
          <span>{dict['connectionFailed']}</span>
        </p>
      </main>
    )
  }

  return (
    <QrsyncBridgeProvider client={client}>
      <main className="qs">
        <div className="qs-tabs" role="tablist">
          {(['send', 'receive'] as const).map((candidate) => (
            <button
              key={candidate}
              type="button"
              role="tab"
              className="qs-tab"
              aria-selected={tab === candidate}
              onClick={() => setTab(candidate)}
            >
              {dict[`nav.${candidate}`]}
            </button>
          ))}
        </div>
        {tab === 'send' ? <SendTab initial={initial} /> : <ReceiveTab />}
      </main>
    </QrsyncBridgeProvider>
  )
}

/** Narrows the recorded `prepare` result into the send tab's starting view. */
function replayOf(input: Record<string, unknown>, data: Record<string, unknown>): {
  input: Record<string, unknown>
  transferId: string
  fileName: string
  totalChunks: number
} | null {
  const view = preparedOf(data)
  if (view === null) return null
  return { input, transferId: view.transferId, fileName: view.fileName, totalChunks: view.totalChunks }
}

/** Re-exported for tests that build their own prepared views. */
export type { PreparedView }
