// F7.3 update push store: `platform:updateState` is a host push with no
// server round-trip, so the desktop's update state lives in a tiny external
// store attached once at boot (main.tsx). The update panel overlays its poll
// result with this store (the desktop host is the updater truth) and the nav
// rail derives the settings red dot from it. Module state — one window owns
// exactly one updater.
import { useSyncExternalStore } from 'react'
import type { UpdateStatus } from '@infinia/v2-protocol'

import type { InfiniaDesktopBridge } from '../platform/desktopBridge.js'

let current: UpdateStatus | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** One `platform:updateState` push; keeps only the latest status. */
export function handleUpdateState(status: UpdateStatus): void {
  current = status
  emit()
}

export function subscribeUpdatePush(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getUpdatePush(): UpdateStatus | null {
  return current
}

/** Test isolation: drops the stored status. */
export function resetUpdatePush(): void {
  current = null
  emit()
}

/** True while a newer version is known — downloading, ready to install, or
 * available for manual download (the red-dot states; 〔2026-12-13 补〕). */
export function updateAvailableOf(status: UpdateStatus | null): boolean {
  return status !== null && (status.status === 'downloading' || status.status === 'ready' || status.status === 'available')
}

/** React seam over the push store. */
export function useUpdatePush(): UpdateStatus | null {
  return useSyncExternalStore(subscribeUpdatePush, getUpdatePush, getUpdatePush)
}

/**
 * Attaches the store to the bridge's `onUpdateState` subscription (F7.3).
 * Returns the unsubscribe function so a hot restart can detach. R27: a stale
 * preload may lack `onUpdateState` — the push degrades to a silent no-op and
 * the panel keeps its poll result.
 */
export function attachUpdatePushFromBridge(bridge: InfiniaDesktopBridge): () => void {
  if (bridge.onUpdateState === undefined) return () => {}
  return bridge.onUpdateState(handleUpdateState)
}
