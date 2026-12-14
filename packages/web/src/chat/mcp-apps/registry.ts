/*
 * Open-App registry (specs/mcp R25, card R6.7 §2): at most 4 App iframes may
 * be open per window. The 5th claim evicts the least-recently-interacted open
 * App by invoking its `onClose` — the card then unmounts its iframe and
 * releases the slot. Module-level on purpose: the cap is per window.
 */

/** R25: the per-window cap of simultaneously open App iframes. */
export const MAX_OPEN_APPS = 4

interface OpenApp {
  onClose: () => void
  lastInteraction: number
}

const openApps = new Map<string, OpenApp>()
let interactionCounter = 0

function nextInteraction(): number {
  interactionCounter += 1
  return interactionCounter
}

function evictLeastRecentlyInteracted(): void {
  let victimKey: string | null = null
  let victimAt = Number.POSITIVE_INFINITY
  for (const [key, app] of openApps) {
    if (app.lastInteraction < victimAt) {
      victimAt = app.lastInteraction
      victimKey = key
    }
  }
  if (victimKey === null) return
  const victim = openApps.get(victimKey)
  openApps.delete(victimKey)
  victim?.onClose()
}

export interface OpenAppHandle {
  /** Releases the slot (idempotent). */
  release(): void
}

/**
 * Claims a slot for `key`. Re-claiming a live key is idempotent. When the cap
 * is full the least-recently-interacted open App receives its `onClose` first.
 */
export function claimOpenApp(key: string, onClose: () => void): OpenAppHandle {
  const existing = openApps.get(key)
  if (existing !== undefined) {
    return { release: () => {
      const current = openApps.get(key)
      if (current === existing) openApps.delete(key)
    } }
  }
  while (openApps.size >= MAX_OPEN_APPS) evictLeastRecentlyInteracted()
  openApps.set(key, { onClose, lastInteraction: nextInteraction() })
  return {
    release: () => {
      const current = openApps.get(key)
      if (current !== undefined && current.onClose === onClose) openApps.delete(key)
    },
  }
}

/** Records an interaction with the open App under `key` (protects it from eviction). */
export function touchOpenApp(key: string): void {
  const app = openApps.get(key)
  if (app !== undefined) app.lastInteraction = nextInteraction()
}

/** Test isolation: forgets every open App without invoking closers. */
export function resetOpenAppsForTests(): void {
  openApps.clear()
  interactionCounter = 0
}
