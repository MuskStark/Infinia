import type { Platform, UpdateCheckResult } from '@infinia/v2-client'

import type { InfiniaDesktopBridge } from '../ipc-contracts.js'

// Desktop Platform implementation (card F7.1 renderer side): every `Platform`
// method maps onto the typed `window.infiniaDesktop` bridge, never onto
// `window.*` or Electron primitives directly. Injected at boot with
// `setPlatform(createDesktopPlatform())` (packages/client registry); the
// browser keeps its own degraded implementation behind the same interface.

declare global {
  interface Window {
    infiniaDesktop?: InfiniaDesktopBridge | undefined
  }
}

/** Reads the bridge the preload exposed; throws an English error when absent. */
export function getInfiniaDesktopBridge(): InfiniaDesktopBridge {
  const bridge = typeof window === 'undefined' ? undefined : window.infiniaDesktop
  if (bridge === undefined) {
    throw new Error(
      'the Infinia desktop bridge is unavailable: createDesktopPlatform() must run inside the Infinia desktop shell (window.infiniaDesktop is not set)',
    )
  }
  return bridge
}

/**
 * Builds the desktop `Platform`. Call at renderer boot before the first
 * render, e.g. `setPlatform(createDesktopPlatform())`; `getPlatform()` then
 * hands it to every component (wiring note: `packages/web` is untouched in
 * this card — the boot line lands with the F7 frontend cards).
 */
export function createDesktopPlatform(bridge: InfiniaDesktopBridge = getInfiniaDesktopBridge()): Platform {
  return {
    pickFiles: (opts) => bridge.pickFiles(opts),
    pickDirectory: () => bridge.pickDirectory(),
    pickFilePath: (opts) => bridge.pickFilePath(opts),
    openExternal: (url) => bridge.openExternal(url),
    revealInFolder: (path) => bridge.revealInFolder(path),
    copyImageToClipboard: (blob) => bridge.copyImageToClipboard(blob),
    copyText: (text) => bridge.copyText(text),
    notify: (title, body) => bridge.notify(title, body),
    windowControls: () => bridge.windowControls(),
    restartBackend: () => bridge.restartBackend(),
    checkForUpdate: async () => {
      const status = await bridge.updateCheck()
      const available = status.latestVersion !== undefined && status.latestVersion !== status.currentVersion
      const result: UpdateCheckResult = {
        available,
        // exactOptionalPropertyTypes: only set `version` when there is one.
        ...(available && status.latestVersion !== undefined ? { version: status.latestVersion } : {}),
      }
      return result
    },
    capabilities: () => {
      const answer = bridge.capabilities()
      return {
        desktop: answer.desktop,
        systemNotifications: answer.systemNotifications,
        updates: answer.updates,
      }
    },
  }
}
