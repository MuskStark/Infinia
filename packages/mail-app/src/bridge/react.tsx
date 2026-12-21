import { createContext, useContext, type ReactNode } from 'react'
import type { BridgeClient } from './client.js'

const BridgeContext = createContext<BridgeClient | null>(null)

export function MailBridgeProvider({ client, children }: { client: BridgeClient; children: ReactNode }): ReactNode {
  return <BridgeContext.Provider value={client}>{children}</BridgeContext.Provider>
}

export function useMailBridge(): BridgeClient {
  const client = useContext(BridgeContext)
  if (client === null) throw new Error('useMailBridge must be used inside MailBridgeProvider')
  return client
}
