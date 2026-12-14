/*
 * Sandbox CSP construction (specs/mcp R26, E26/E27, card R6.7 §2): the
 * resource `_meta.ui.csp` names the origins the App may load assets from and
 * connect to. Every origin must be a bare https host — no wildcard, no IP,
 * no `.local`/`.localhost`, no path/query/hash, no credentials — otherwise
 * the whole resource is rejected (`INVALID_ORIGIN`) and the card fails.
 */
export class AppResourceError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'AppResourceError'
    this.code = code
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** IPv4 literal or bracketed/colon IPv6 shapes. */
function isIpLiteral(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')
}

function validOrigin(item: unknown): string | null {
  if (typeof item !== 'string') return null
  let url: URL
  try {
    url = new URL(item)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username !== '' || url.password !== '') return null
  if (url.pathname !== '/') return null
  if (url.search !== '' || url.hash !== '') return null
  const host = url.hostname
  if (!host.includes('.') || host.endsWith('.') || host.includes('*')) return null
  if (isIpLiteral(host)) return null
  if (host.endsWith('.localhost') || host.endsWith('.local')) return null
  return url.origin
}

/** Validates each entry; the first invalid one rejects the whole list. */
export function validateOrigins(domains: unknown): string[] {
  if (!Array.isArray(domains)) throw new AppResourceError('INVALID_ORIGIN')
  const origins: string[] = []
  for (const item of domains) {
    const origin = validOrigin(item)
    if (origin === null) throw new AppResourceError('INVALID_ORIGIN')
    if (!origins.includes(origin)) origins.push(origin)
  }
  return origins
}

interface ResourceCsp {
  readonly resourceDomains?: unknown
  readonly connectDomains?: unknown
}

function readCsp(meta: unknown): ResourceCsp {
  if (!isPlainObject(meta)) return {}
  const ui = meta.ui
  if (!isPlainObject(ui)) return {}
  const csp = ui.csp
  if (!isPlainObject(csp)) return {}
  return csp
}

function directive(name: string, prefix: string, origins: readonly string[]): string {
  const head = prefix === '' ? name : `${name} ${prefix}`
  if (origins.length > 0) return `${head} ${origins.join(' ')}`
  // A directive without a fixed prefix collapses to 'none' when empty (R26).
  return prefix === '' ? `${name} 'none'` : head
}

/** Asset origins feed script/style/img/font/media; connect origins feed connect-src. */
export function buildCsp(meta: unknown): { csp: string; origins: string[] } {
  const csp = readCsp(meta)
  const assets = validateOrigins(csp.resourceDomains ?? [])
  const connect = validateOrigins(csp.connectDomains ?? [])
  const origins = [...assets]
  for (const origin of connect) {
    if (!origins.includes(origin)) origins.push(origin)
  }
  const directives = [
    "default-src 'none'",
    directive('script-src', "'unsafe-inline'", assets),
    directive('style-src', "'unsafe-inline'", assets),
    directive('img-src', 'data:', assets),
    directive('font-src', '', assets),
    directive('media-src', '', assets),
    directive('connect-src', '', connect),
    "frame-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ]
  return { csp: directives.join('; '), origins }
}
