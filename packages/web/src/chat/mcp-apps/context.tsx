/*
 * Provider seam (card R6.7 §2): the chat page provides everything an App card
 * needs — the api object, the platform port, the session it belongs to and
 * the composer draft seam. Embedded message lists rendered without the
 * provider simply show no Apps (`useMcpApps()` resolves to null).
 */
import { createContext, useContext, type ReactNode } from 'react'
import type { Api, Platform } from '@infinia/v2-client'

export interface McpAppsContextValue {
  /** The session the cards live in; null on the new-session page. */
  sessionId: string | null
  api: Api
  platform: Platform
  /** Draft key the ui/message confirm writes to (the composer's key). */
  draftKey: string
  setDraft(key: string, text: string): void
  openExternal(url: string): Promise<void>
}

const McpAppsContext = createContext<McpAppsContextValue | null>(null)

export function McpAppsProvider({ value, children }: { value: McpAppsContextValue; children: ReactNode }): ReactNode {
  return <McpAppsContext.Provider value={value}>{children}</McpAppsContext.Provider>
}

/** Null outside a provider — embedded lists show no Apps. */
export function useMcpApps(): McpAppsContextValue | null {
  return useContext(McpAppsContext)
}
