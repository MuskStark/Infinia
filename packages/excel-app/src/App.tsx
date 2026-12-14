import { useEffect, useReducer, useState, type ReactNode } from 'react'
import { useApp } from '@modelcontextprotocol/ext-apps/react'
import type { App } from '@modelcontextprotocol/ext-apps'
import { APP_INFO, createAppBridgeClient } from './bridge/real.js'
import { ExcelBridgeProvider } from './bridge/react.js'
import { dictionary } from './i18n.js'
import { Alert } from './ui/Icons.js'
import { Wizard } from './wizard/Wizard.js'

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

  // The palette switches on data-theme and defaults to light; the host sends no styles (R28).
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', client.theme)
    document.documentElement.lang = client.locale
  })

  if (error !== null) {
    return (
      <main className="xl">
        <p className="xl-alert" role="alert"><Alert /><span>{dictionary(client.locale)['connectionFailed']}</span></p>
      </main>
    )
  }

  return (
    <ExcelBridgeProvider client={client}>
      <Wizard />
    </ExcelBridgeProvider>
  )
}
