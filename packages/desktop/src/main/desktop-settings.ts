import { readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'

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
 * 〔2026-12-29 补 · 安全审查〕: the address table now covers **every**
 * non-public range — the same table the agent egress guard enforces
 * (`packages/adapters/src/store/guarded-http.ts`, specs/store S-12 R2): "this
 * network" 0/8, CGNAT 100.64/10, benchmarking 198.18/15, IETF protocol
 * assignments 192.0.0/24, multicast 224/4, reserved 240/4, plus the IPv6
 * unspecified/loopback/ULA/link-local/deprecated site-local space, with
 * IPv4-mapped and NAT64 forms judged by their inner IPv4. The desktop shell
 * keeps no `@infinia/v2-adapters` dependency (architecture.json), so the
 * table lives here (mirroring `packages/server/src/routes/search.ts`) and is
 * kept in step by these tests. Public hosts pass; a quad-shaped name with an
 * out-of-range octet fails closed.
 */
export function isPrivateHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, '').replace(/^\[/, '').replace(/\]$/, '')
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return true
  // The RFC 6761/8375 home-network pseudo-TLDs: LAN-only by construction.
  if (name.endsWith('.lan') || name.endsWith('.internal')) return true
  // A colon-shaped name is an IPv6 literal or nothing a public host uses:
  // judge the literal, fail closed on an unparsable one (before the bare-
  // hostname rule below — a global like `2606:4700::1111` has no dot).
  if (name.includes(':')) return net.isIP(name) === 6 ? isRefusedIpv6(name) : true
  if (!name.includes('.')) return true // bare hostname (e.g. `searx`) — LAN-only by construction
  const quad = ipv4OctetsOf(name)
  if (quad !== null) return quad.ok ? isRefusedIpv4(quad.octets) : true
  return false
}

/** The four octets of an IPv4-shaped hostname; `ok:false` = malformed (fail closed). */
function ipv4OctetsOf(name: string): { ok: boolean; octets: number[] } | null {
  const pieces = name.split('.')
  if (pieces.length !== 4) return null
  const octets: number[] = []
  for (const piece of pieces) {
    if (!/^\d{1,3}$/.test(piece)) return { ok: false, octets }
    const value = Number(piece)
    if (value > 255) return { ok: false, octets }
    octets.push(value)
  }
  return { ok: true, octets }
}

/**
 * The non-public IPv4 ranges (specs/store S-12 R2): loopback, RFC 1918, "this
 * network", multicast and reserved, link-local, CGNAT / RFC 6598 shared
 * address space, RFC 2544 benchmarking, and the IETF protocol assignments.
 */
function isRefusedIpv4(octets: number[]): boolean {
  const [first = -1, second = -1, third = -1] = octets
  return (
    first === 127 || // loopback
    first === 10 || // RFC 1918
    first === 0 || // "this network", including the unspecified 0.0.0.0
    first >= 224 || // multicast 224/4 and reserved 240/4
    (first === 172 && second >= 16 && second <= 31) || // RFC 1918
    (first === 192 && second === 168) || // RFC 1918
    (first === 169 && second === 254) || // link-local
    (first === 100 && second >= 64 && second <= 127) || // RFC 6598 shared address space
    (first === 198 && second >= 18 && second <= 19) || // RFC 2544 benchmarking
    (first === 192 && second === 0 && third === 0) // RFC 6890 IETF protocol assignments
  )
}

/** Expands an IPv6 literal into its eight 16-bit groups, or null. */
function parseIpv6Groups(text: string): number[] | null {
  const halves = text.split('::')
  if (text.includes('%') || halves.length > 2) return null // zone id → fail closed
  const parseSide = (side: string): number[] | null => {
    if (side === '') return []
    const groups: number[] = []
    const segments = side.split(':')
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index] ?? ''
      const octets = segment.includes('.') ? ipv4OctetsOf(segment) : null
      if (octets !== null && octets.ok && index === segments.length - 1) {
        groups.push(((octets.octets[0] ?? 0) << 8) | (octets.octets[1] ?? 0), ((octets.octets[2] ?? 0) << 8) | (octets.octets[3] ?? 0))
      } else if (octets === null && /^[0-9a-f]{1,4}$/.test(segment)) {
        groups.push(Number.parseInt(segment, 16))
      } else {
        return null
      }
    }
    return groups
  }
  const head = parseSide(halves[0] ?? '')
  const tail = parseSide(halves[1] ?? '')
  if (head === null || tail === null) return null
  const total = head.length + tail.length
  if (total > 8 || (halves.length === 1 && total !== 8)) return null
  return [...head, ...new Array<number>(8 - total).fill(0), ...tail]
}

/**
 * The non-public IPv6 space (specs/store S-12 R2): the unspecified address,
 * loopback, IPv4-mapped and NAT64 forms (judged by their inner IPv4), unique
 * local fc00::/7, link-local fe80::/10 and the deprecated site-local
 * fec0::/10. Unparsable input fails closed.
 */
function isRefusedIpv6(address: string): boolean {
  const groups = parseIpv6Groups(address)
  if (groups === null) return true
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups
  const tail = [g1, g2, g3, g4, g5, g6, g7]
  if (g0 === 0 && tail.every((group) => group === 0)) return true // ::
  if (g0 === 0 && g7 === 1 && tail.slice(0, 6).every((group) => group === 0)) return true // ::1
  const inner = (): number[] => [(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]
  if (g0 === 0 && g5 === 0xffff && [g1, g2, g3, g4].every((group) => group === 0)) {
    return isRefusedIpv4(inner()) // ::ffff:a.b.c.d
  }
  if (g0 === 0x64 && g1 === 0xff9b && [g2, g3, g4, g5].every((group) => group === 0)) {
    return isRefusedIpv4(inner()) // 64:ff9b::/96, the NAT64 well-known prefix
  }
  return (g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0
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
