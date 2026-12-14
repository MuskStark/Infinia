/*
 * A configurable fake Platform for settings-page tests (F4.8–F4.11): every
 * method is a recording vitest stub resolving with a benign value, so pages
 * can assert "打开/复制/更改" flows without a host. `desktop` controls the
 * capabilities().desktop gate (browser pages hide those buttons),
 * `updates` the install gate.
 */
import { vi } from 'vitest'
import type { Platform, PlatformCapabilities } from '@infinia/v2-client'

export interface FakePlatformOptions {
  desktop?: boolean
  updates?: boolean
  /** pickDirectory() resolves this (null = dismissed, the browser default). */
  directory?: string | null
  /** revealInFolder() resolves this (false = unavailable). */
  revealed?: boolean
}

export interface FakePlatform extends Platform {
  capabilitiesValue: PlatformCapabilities
}

export function createFakePlatform(options: FakePlatformOptions = {}): FakePlatform {
  const capabilitiesValue: PlatformCapabilities = {
    desktop: options.desktop ?? false,
    systemNotifications: options.desktop ?? false,
    updates: options.updates ?? false,
  }
  return {
    pickFiles: vi.fn(() => Promise.resolve([])),
    pickDirectory: vi.fn(() => Promise.resolve(options.directory ?? null)),
    pickFilePath: vi.fn(() => Promise.resolve(null)),
    openExternal: vi.fn(() => Promise.resolve()),
    revealInFolder: vi.fn(() => Promise.resolve(options.revealed ?? true)),
    copyImageToClipboard: vi.fn(() => Promise.resolve()),
    copyText: vi.fn(() => Promise.resolve()),
    notify: vi.fn(() => Promise.resolve()),
    windowControls: vi.fn(() => ({
      minimize: () => Promise.resolve(),
      maximize: () => Promise.resolve(),
      close: () => Promise.resolve(),
    })),
    restartBackend: vi.fn(() => Promise.resolve()),
    checkForUpdate: vi.fn(() => Promise.resolve({ available: false })),
    capabilities: vi.fn(() => capabilitiesValue),
    capabilitiesValue,
  }
}
