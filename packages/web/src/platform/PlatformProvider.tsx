// React seam over the client's Platform registry (frontend plan §2.4, card
// F0.6): components resolve the host via usePlatform() instead of touching
// window.* desktop objects. The desktop shell injects its preload-backed
// platform as a prop; everything else falls back to the browser registry.
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { getPlatform, type Platform } from '@infinia/v2-client'

/**
 * Exported so hooks that must degrade outside the provider stack (bare
 * router shells, F7.2's chrome) can resolve the platform the same way this
 * provider does — context first, registry default second — without the
 * throwing `usePlatform()`.
 */
export const PlatformContext = createContext<Platform | undefined>(undefined)

export interface PlatformProviderProps {
  /** Overrides the registry default; undefined uses getPlatform(). */
  platform: Platform | undefined
  children: ReactNode
}

export function PlatformProvider({ platform, children }: PlatformProviderProps) {
  const resolved = useMemo(() => platform ?? getPlatform(), [platform])
  return <PlatformContext.Provider value={resolved}>{children}</PlatformContext.Provider>
}

export function usePlatform(): Platform {
  const platform = useContext(PlatformContext)
  if (platform === undefined) {
    throw new Error('usePlatform must be used within PlatformProvider')
  }
  return platform
}

/**
 * The non-throwing variant: context first, registry default (the browser
 * fallback) second — the same resolution PlatformProvider applies. Chrome
 * that must degrade outside the provider stack (F7.2's window controls)
 * uses this instead of crashing bare shells.
 */
export function useOptionalPlatform(): Platform {
  return useContext(PlatformContext) ?? getPlatform()
}
