// React seam over the injected Api client (card F2.1). `App` receives the
// Api as a prop (desktop injects it; the browser build creates one), and
// every chat hook resolves it here instead of reaching into module state.
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { Api } from '@infinia/v2-client'

const ApiContext = createContext<Api | null>(null)

export interface ApiProviderProps {
  api: Api
  children: ReactNode
}

export function ApiProvider({ api, children }: ApiProviderProps) {
  const value = useMemo(() => api, [api])
  return <ApiContext.Provider value={value}>{children}</ApiContext.Provider>
}

/** The Api handed to <App>; throws a developer error without a provider. */
export function useApi(): Api {
  const api = useContext(ApiContext)
  if (api === null) {
    throw new Error('useApi must be used within ApiProvider: no Api was provided above this component.')
  }
  return api
}

/**
 * Non-throwing variant for chrome outside the chat page (the tab bar reads
 * the sessions list for its titles but must keep working in bare previews
 * and tests without a provider): null means every query using it stays
 * disabled.
 */
export function useOptionalApi(): Api | null {
  return useContext(ApiContext)
}
