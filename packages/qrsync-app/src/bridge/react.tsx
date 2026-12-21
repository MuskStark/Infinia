import { createContext, useContext, type ReactNode } from 'react'
import type { BridgeClient } from './client.js'

const BridgeContext = createContext<BridgeClient | null>(null)

export function QrsyncBridgeProvider({ client, children }: { client: BridgeClient; children: ReactNode }): ReactNode {
  return <BridgeContext.Provider value={client}>{children}</BridgeContext.Provider>
}

export function useQrsyncBridge(): BridgeClient {
  const client = useContext(BridgeContext)
  if (client === null) throw new Error('useQrsyncBridge must be used inside QrsyncBridgeProvider')
  return client
}
