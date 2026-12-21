import { createContext, useContext, type ReactNode } from 'react'
import type { LearningBridgeClient } from './client.js'

const BridgeContext = createContext<LearningBridgeClient | null>(null)

export function LearningBridgeProvider({ client, children }: { client: LearningBridgeClient; children: ReactNode }): ReactNode {
  return <BridgeContext.Provider value={client}>{children}</BridgeContext.Provider>
}

export function useLearningBridge(): LearningBridgeClient {
  const client = useContext(BridgeContext)
  if (client === null) throw new Error('useLearningBridge must be used inside LearningBridgeProvider')
  return client
}
