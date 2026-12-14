import { readFileSync, writeFileSync } from 'node:fs'

import {
  DEFAULT_DESKTOP_SETTINGS,
  DesktopSettingsSchema,
  mergeExtensionSettings,
  type DesktopProxyMode,
  type DesktopSettings,
} from '@infinia/v2-protocol'

// Desktop-shell settings (specs/desktop R29, specs/settings R37): the
// execution core of the `ext.desktop` group. Pure module — no `electron`
// import — so the merge/proxy/accelerator decisions are unit-testable; the
// Electron effects (tray, proxy session, power-save blocker, global
// shortcut, login item) are wired in `index.ts` around these answers.

/** Persistence port: the main process keeps exactly one current group. */
export interface DesktopSettingsStorePort {
  read(): DesktopSettings
  write(settings: DesktopSettings): void
}

/**
 * Merges a stored (possibly corrupt or partial) group over the defaults,
 * field by field: a mistyped field reads as the default instead of poisoning
 * the rest (specs/settings R37 — the feature validates its own group).
 */
export function parseDesktopSettings(stored: unknown): DesktopSettings {
  return mergeExtensionSettings(DesktopSettingsSchema, DEFAULT_DESKTOP_SETTINGS, stored)
}

/**
 * JSON-file persistence in the userData directory (`ext.desktop` mirror,
 * R29 ①). Both directions are synchronous: the read must answer before
 * `app.whenReady()` (hardware-acceleration switch, R29 ②) and a synchronous
 * write cannot be lost to a fast quit. A failing read or write keeps the
 * defaults / the in-memory group instead of failing the user action.
 */
export function createFileDesktopSettingsStore(filePath: string): DesktopSettingsStorePort {
  let cached: DesktopSettings | null = null
  return {
    read: () => {
      if (cached !== null) return cached
      try {
        const raw = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
        cached = parseDesktopSettings(raw)
      } catch {
        cached = { ...DEFAULT_DESKTOP_SETTINGS }
      }
      return cached
    },
    write: (settings) => {
      cached = settings
      try {
        writeFileSync(filePath, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'w' })
      } catch {
        // Keep the in-memory value; the next successful push re-persists.
      }
    },
  }
}

export type SessionProxyConfig = { mode: 'system' | 'direct' } | { mode: 'fixed_servers'; proxyRules: string }

/**
 * The Chromium session-proxy config for the group (R29 ④). A `custom` mode
 * with an empty server has nothing to point at: `null` = leave the current
 * session proxy untouched.
 */
export function sessionProxyOf(settings: DesktopSettings): SessionProxyConfig | null {
  const mode: DesktopProxyMode = settings.proxyMode
  if (mode === 'system') return { mode: 'system' }
  if (mode === 'none') return { mode: 'direct' }
  const server = settings.proxyServer.trim()
  if (server === '') return null
  return { mode: 'fixed_servers', proxyRules: server }
}

/**
 * Whether the search-adapter target points at the local network
 * (loopback, RFC1918/link-local ranges, `.local`, or a bare hostname
 * without dots — specs/http tools/search row, specs/settings R37).
 */
export function isPrivateHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, '')
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return true
  // The RFC 6761/8375 home-network pseudo-TLDs: LAN-only by construction.
  if (name.endsWith('.lan') || name.endsWith('.internal')) return true
  if (!name.includes('.')) return true // bare hostname (e.g. `searx`) — LAN-only by construction
  if (name === '::1' || name === '[::1]') return true
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(name)
  if (ipv4 !== null) {
    const octets = ipv4.slice(1).map((part) => Number(part))
    const [a, b] = octets as [number, number, number, number]
    if (octets.some((octet) => octet > 255)) return false
    if (a === 127 || a === 10 || a === 0) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 169 && b === 254) return true
  }
  return false
}

/** `CommandOrControl+X` for the 显示应用 global shortcut; `null` = unbound. */
export function globalShortcutAcceleratorOf(showAppKey: string): string | null {
  const key = showAppKey.trim().toLowerCase()
  if (!/^[a-z0-9,]$/.test(key)) return null
  return `CommandOrControl+${key === ',' ? ',' : key.toUpperCase()}`
}

/**
 * The backend-child proxy environment (R29 ④): `custom` mode exports the
 * standard proxy variables plus `NODE_USE_ENV_PROXY=1` (Node's built-in
 * fetch honours them), `none` exports `NO_PROXY=*` so an inherited
 * environment cannot sneak a proxy in, `system` exports nothing (Node has
 * no notion of the OS proxy; the Chromium leg covers it). Applied at the
 * next backend start — the settings page says so.
 */
export function backendProxyEnvOf(settings: DesktopSettings): Record<string, string> {
  if (settings.proxyMode === 'custom') {
    const server = settings.proxyServer.trim()
    if (server === '') return {}
    const url = /^https?:\/\//.test(server) ? server : `http://${server}`
    return { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: url, HTTPS_PROXY: url, NO_PROXY: '127.0.0.1,localhost' }
  }
  if (settings.proxyMode === 'none') return { NO_PROXY: '*' }
  return {}
}
