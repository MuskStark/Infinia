import { createBrowserPlatform } from './browser.js'
import type { Platform } from './types.js'

// Injectable Platform registry (card F0.6): the desktop shell calls setPlatform()
// with its preload-backed implementation at boot; everything else reads
// getPlatform(), which lazily creates and caches the browser fallback.

let override: Platform | null = null
let browserFallback: Platform | null = null

export function setPlatform(platform: Platform): void {
  override = platform
}

export function getPlatform(): Platform {
  if (override !== null) return override
  if (browserFallback === null) browserFallback = createBrowserPlatform()
  return browserFallback
}

/** Clears an injected implementation; for tests. The browser cache is kept. */
export function resetPlatform(): void {
  override = null
}
