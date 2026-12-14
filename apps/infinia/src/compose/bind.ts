/**
 * Bind-address policy of the local and cloud hosts (specs/cli R3 / R8,
 * 〔2026-12-13 补 · 代码审查〕). Both hosts are built for loopback use: the
 * hosted HTML, the sign-up form and the health route are served without
 * authentication, so binding to anything else needs an explicit confirmation
 * flag, and the composition roots harden what they expose when it is given.
 */

/** The flag that confirms a non-loopback bind. */
export const ALLOW_REMOTE_FLAG = '--allow-remote'

/** Parses dotted-quad text; `null` for anything else. */
function ipv4Octets(address: string): number[] | null {
  const parts = address.split('.')
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const value = Number(part)
    if (value > 255) return null
    octets.push(value)
  }
  return octets
}

function isLoopbackIpv4(octets: number[]): boolean {
  return octets[0] === 127
}

/** Expands an IPv6 address to its 8 hex groups; `null` if unparsable. */
function ipv6Groups(address: string): string[] | null {
  let text = address
  const zone = text.indexOf('%')
  if (zone !== -1) text = text.slice(0, zone)
  const doubleColon = text.indexOf('::')
  if (doubleColon !== -1) {
    if (text.indexOf('::', doubleColon + 1) !== -1) return null
    const left = text.slice(0, doubleColon).split(':').filter((part) => part !== '')
    const right = text.slice(doubleColon + 2).split(':').filter((part) => part !== '')
    const missing = 8 - left.length - right.length
    if (missing < 0) return null
    return [...left, ...Array.from({ length: missing }, () => '0'), ...right]
  }
  const groups = text.split(':')
  return groups.length === 8 ? groups : null
}

function isLoopbackIpv6(address: string): boolean {
  const groups = ipv6Groups(address.toLowerCase())
  if (groups === null) return false
  // `::1`, and the IPv4-mapped `::ffff:127.0.0.1`.
  const last = groups[7]
  if (last !== undefined && last.includes('.')) {
    const octets = ipv4Octets(last)
    return groups.slice(0, 5).every((group) => group === '0') && octets !== null && isLoopbackIpv4(octets)
  }
  return groups.slice(0, 7).every((group) => group === '0') && last === '1'
}

/**
 * True when `host` binds only the loopback interface: `localhost`,
 * `127.0.0.0/8`, `::1` (brackets and an IPv6 zone tolerated). Unspecified
 * (`0.0.0.0`, `::`), any other address and any hostname are `false` — a name
 * that is not `localhost` counts as remote, since where it resolves is not
 * knowable without a lookup.
 */
export function isLoopbackHost(host: string): boolean {
  const trimmed = host.trim()
  if (trimmed === '') return false
  if (trimmed === 'localhost') return true
  const unbracketed = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed
  const octets = ipv4Octets(unbracketed)
  if (octets !== null) return isLoopbackIpv4(octets)
  return isLoopbackIpv6(unbracketed)
}

/** Usage error raised for a non-loopback bind without the confirmation flag. */
export class RemoteBindError extends Error {
  readonly host: string

  constructor(host: string) {
    super(
      `Refusing to bind to non-loopback address ${host}: this host serves unauthenticated pages and is built for local use. ` +
        `Pass ${ALLOW_REMOTE_FLAG} to confirm.`,
    )
    this.name = 'RemoteBindError'
    this.host = host
  }
}

/** The effective bind: the address, and whether it reaches beyond loopback. */
export interface BindDecision {
  host: string
  remote: boolean
}

/**
 * Decides the bind: a loopback address passes; any other address needs
 * `allowRemote`, otherwise a `RemoteBindError` naming the flag is raised.
 */
export function resolveBindAddress(host: string, allowRemote: boolean): BindDecision {
  if (isLoopbackHost(host)) return { host, remote: false }
  if (!allowRemote) throw new RemoteBindError(host)
  return { host, remote: true }
}
