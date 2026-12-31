import { isIP } from 'node:net'

/**
 * The trusted-proxy configuration of the cloud host (specs/account R4 补
 * 〔2026-12-30 补 · 安全审查〕): every per-address budget and the audit trail
 * key on the socket peer unless the peer sits inside this set — only then may
 * forwarded headers (`CF-Connecting-IP`, `X-Forwarded-For`) name the client.
 * The configured value is the comma-separated list of proxy IP/CIDR ranges
 * (environment `INFINIA_CLOUD_TRUSTED_PROXIES`, flag `--trusted-proxies`);
 * the same list also drives Fastify's `trustProxy`, so `request.ip` and
 * {@link clientIpOf} resolve one and the same rule.
 *
 * The matcher is deliberately small and dependency-free: an entry is a plain
 * IPv4/IPv6 address or `address/prefix`, compared as masked bit strings; an
 * IPv4-mapped IPv6 address (`::ffff:10.0.0.1`, how a dual-stack socket may
 * report an IPv4 peer) reads as its IPv4 value.
 */

/** One validated trusted-proxy set: its CIDR ranges and the membership test. */
export interface TrustedProxies {
  /** The ranges as normalized CIDR strings (Fastify's `trustProxy` form). */
  readonly ranges: readonly string[]
  /** `true` when `address` — an IP, possibly `::ffff:`-mapped — falls in a range. */
  contains(address: string): boolean
}

/** Raised for an `INFINIA_CLOUD_TRUSTED_PROXIES` entry that is not a valid IP/CIDR. */
export class TrustedProxyConfigError extends Error {
  readonly code = 'CLOUD_TRUSTED_PROXIES_INVALID'

  constructor(entry: string, reason: string) {
    super(`INFINIA_CLOUD_TRUSTED_PROXIES entry "${entry}" is not a valid IP address or CIDR range: ${reason}`)
    this.name = 'TrustedProxyConfigError'
  }
}

/** A parsed entry: the network's bits, its family and the prefix length. */
interface ProxyRange {
  readonly network: bigint
  readonly prefix: number
  readonly family: 4 | 6
}

const FAMILY_SIZE = { 4: 32, 6: 128 } as const

/** The default set: the host's own loopback — the peer of a request from the same machine. */
export const LOOPBACK_TRUSTED_PROXIES: TrustedProxies = build(['127.0.0.0/8', '::1/128'])

/**
 * The legacy `--trust-proxy` / `INFINIA_CLOUD_TRUST_PROXY=1` shorthand: the
 * loopback plus the private-network ranges (RFC 1918, IPv6 ULA, link-local) —
 * every address a tunnel connector, a compose network or a LAN reverse proxy
 * connects from, and nothing from the open internet.
 */
export const PRIVATE_TRUSTED_PROXIES: TrustedProxies = build([
  '127.0.0.0/8',
  '::1/128',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  'fc00::/7',
  'fe80::/10',
])

/**
 * Parses the configured value into a {@link TrustedProxies} set; `undefined`
 * and blank read as the loopback-only default. An invalid entry throws
 * {@link TrustedProxyConfigError} — at startup, never mid-request.
 */
export function parseTrustedProxies(value: string | undefined): TrustedProxies {
  const entries = (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (entries.length === 0) return LOOPBACK_TRUSTED_PROXIES
  return build(entries)
}

function build(entries: readonly string[]): TrustedProxies {
  const ranges = entries.map(parseEntry)
  return {
    ranges: ranges.map(rangeText),
    contains(address: string): boolean {
      const probe = parseIp(address)
      if (probe === null) return false
      return ranges.some((range) => sameSubnet(range, probe))
    },
  }
}

/** The probe address as bits: an IPv4-mapped IPv6 text resolves to its IPv4 value. */
function parseIp(address: string): { bits: bigint; family: 4 | 6 } | null {
  const text = address.split('%')[0] ?? ''
  if (isIP(text) === 4) {
    const bits = ipv4Bits(text)
    return bits === null ? null : { bits, family: 4 }
  }
  if (isIP(text) !== 6) return null
  const bits = ipv6Bits(text)
  if (bits === null) return null
  if ((bits >> 32n) === 0xffffn) return { bits: bits & 0xffffffffn, family: 4 }
  return { bits, family: 6 }
}

function parseEntry(entry: string): ProxyRange {
  const parts = entry.split('/')
  if (parts.length > 2) throw new TrustedProxyConfigError(entry, 'at most one "/" is allowed')
  const address = parts[0]?.trim() ?? ''
  const probe = parseIp(address)
  if (probe === null) throw new TrustedProxyConfigError(entry, 'the address does not parse as IPv4 or IPv6')
  let prefix = parts.length === 2 ? prefixOf(entry, parts[1] ?? '') : FAMILY_SIZE[probe.family]
  const written6 = isIP(address.split('%')[0] ?? '') === 6
  if (written6 && probe.family === 4) {
    // The entry is spelled as an IPv4-mapped IPv6 address: its prefix counts
    // from the start of the full IPv6 form, so it maps onto 96 + the v4 bits.
    if (prefix < 96 || prefix > 128) {
      throw new TrustedProxyConfigError(entry, 'an IPv4-mapped IPv6 range must carry a prefix of 96..128')
    }
    prefix -= 96
  }
  if (prefix > FAMILY_SIZE[probe.family]) {
    throw new TrustedProxyConfigError(entry, `the prefix must be 0..${String(FAMILY_SIZE[probe.family])} for this address family`)
  }
  return { network: probe.bits, prefix, family: probe.family }
}

/** The range as Fastify's `trustProxy` takes it: a mapped entry renders as its IPv4 subnet. */
function rangeText(range: ProxyRange): string {
  const address = range.family === 4 ? ipv4Text(range.network) : ipv6Text(range.network)
  return `${address}/${String(range.prefix)}`
}

function prefixOf(entry: string, raw: string): number {
  if (!/^\d+$/.test(raw)) throw new TrustedProxyConfigError(entry, 'the prefix must be a plain decimal number')
  return Number(raw)
}

function sameSubnet(range: ProxyRange, probe: { bits: bigint; family: 4 | 6 }): boolean {
  if (range.family !== probe.family) return false
  const shift = BigInt(FAMILY_SIZE[range.family] - range.prefix)
  return range.network >> shift === probe.bits >> shift
}

function ipv4Bits(text: string): bigint | null {
  const groups = text.split('.')
  if (groups.length !== 4) return null
  let bits = 0n
  for (const group of groups) {
    if (!/^\d+$/.test(group)) return null
    const value = Number(group)
    if (value > 255) return null
    bits = (bits << 8n) | BigInt(value)
  }
  return bits
}

function ipv4Text(bits: bigint): string {
  return [24n, 16n, 8n, 0n].map((shift) => String((bits >> shift) & 0xffn)).join('.')
}

function ipv6Text(bits: bigint): string {
  const groups: number[] = []
  for (let shift = 112n; shift >= 0n; shift -= 16n) groups.push(Number((bits >> shift) & 0xffffn))
  // The longest run of two or more zero groups collapses to "::" (RFC 5952);
  // a tie goes to the leftmost run.
  let bestStart = -1
  let bestLength = 1
  let index = 0
  while (index < groups.length) {
    if (groups[index] !== 0) {
      index += 1
      continue
    }
    const start = index
    while (index < groups.length && groups[index] === 0) index += 1
    const length = index - start
    if (length > bestLength) {
      bestStart = start
      bestLength = length
    }
  }
  if (bestStart === -1) return groups.map((group) => group.toString(16)).join(':')
  const head = groups.slice(0, bestStart).map((group) => group.toString(16)).join(':')
  const tail = groups.slice(bestStart + bestLength).map((group) => group.toString(16)).join(':')
  return `${head}::${tail}`
}

/** Expands an IPv6 text (with its optional dotted-quad tail) into 128 bits. */
function ipv6Bits(text: string): bigint | null {
  const quad = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (quad !== null) {
    const low = ipv4Bits(quad[2] ?? '')
    if (low === null) return null
    return ipv6Groups(`${quad[1] ?? ''}${(low >> 16n).toString(16)}:${(low & 0xffffn).toString(16)}`)
  }
  return ipv6Groups(text)
}

function ipv6Groups(text: string): bigint | null {
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = (halves[0] ?? '').split(':').filter((group) => group !== '')
  const tail = halves.length === 2 ? (halves[1] ?? '').split(':').filter((group) => group !== '') : undefined
  if (tail === undefined) {
    if (head.length !== 8) return null
    return foldGroups(head)
  }
  if (head.length + tail.length > 8) return null
  const missing = 8 - head.length - tail.length
  return foldGroups([...head, ...Array<string>(missing).fill('0'), ...tail])
}

function foldGroups(groups: readonly string[]): bigint | null {
  if (groups.length !== 8) return null
  let bits = 0n
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null
    bits = (bits << 16n) | BigInt(parseInt(group, 16))
  }
  return bits
}
