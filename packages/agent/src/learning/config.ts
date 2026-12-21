import { LearningError } from '@infinia/v2-protocol'

import { asRecord } from './parse.js'

/**
 * The learning configuration (specs/happylearning R1/R2): the JSON text the
 * user exported from the original project, validated and decoded into the
 * platform URLs, the course-kind codes and the request-header profiles with
 * their `extends` chains. The text carries no secrets — the PASSKEY lives
 * separately (R7) — and the write-interface URLs (`enterLesson`,
 * `uploadLearn`) are ignored: this engine is read-only.
 */

/** Maximum number of header tables followed in one `extends` chain (specs/happylearning R2). */
export const LEARNING_PROFILE_CHAIN_MAX_DEPTH = 8

/** The Accept header appended when no profile in the chain sets one (specs/happylearning R3). */
export const LEARNING_DEFAULT_ACCEPT = 'application/json, text/plain, */*'

/** One header table (specs/happylearning R2): the resolved entries plus an optional `extends` target. */
export interface LearningProfileTable {
  /** The entries: the `headers` wrapper object first, the flat entries merged over it. */
  headers: Record<string, string>
  /** The `extends` target name (`common` or another profile); undefined at the chain root. */
  extends: string | undefined
}

/** The parsed configuration (specs/happylearning R1). */
export interface LearningConfig {
  /** The platform origin plus context path, without a trailing `/` (R1). */
  baseUrl: string
  /** The three read-interface URLs; absolute http(s) URLs stay as-is when building requests. */
  urls: { personInfo: string; lessonList: string; lessonInfo: string }
  /** The two course-kind codes (R1/R11). */
  lessonType: { MajorSubject: string; ElectiveSubject: string }
  /** The shared table every profile may `extends` (R2). */
  common: LearningProfileTable
  /** The named profiles; R1 requires `personInfoPost`, `portalGet` and `mainSiteGet`. */
  profiles: Record<string, LearningProfileTable>
}

/** The headers appended after the profile merge (specs/happylearning R3): the normalized cookie and the R6 token header. */
export interface LearningDynamicHeaders {
  /** The normalized PASSKEY cookie string (R5), sent as the `Cookie` header. */
  cookie: string
  /** The R6 token header of the interface family (`M0biletoken` old, `m0biletoken` course). */
  tokenHeader: Record<string, string>
}

/** The profile names R1 requires inside `profiles`. */
const REQUIRED_PROFILES = ['personInfoPost', 'portalGet', 'mainSiteGet'] as const

/** Hop-by-hop headers dropped after the merge, matched case-insensitively (specs/happylearning R3). */
const HOP_BY_HOP = new Set(['connection', 'content-length', 'host', 'expect', 'upgrade', 'transfer-encoding'])

/** The object key of a display path's last segment (`urls.baseUrl` reads `baseUrl`). */
function keyOf(path: string): string {
  const dot = path.lastIndexOf('.')
  return dot < 0 ? path : path.slice(dot + 1)
}

/** Reads a required JSON-object field, naming the path in the failure (R1). */
function requireObject(source: Record<string, unknown>, path: string): Record<string, unknown> {
  const value = source[keyOf(path)]
  if (value === undefined || value === null) {
    throw new LearningError('CONFIG_INVALID', `learning config ${path} is missing`)
  }
  const record = asRecord(value)
  if (record === null) {
    throw new LearningError('CONFIG_INVALID', `learning config ${path} must be a JSON object`)
  }
  return record
}

/** Reads a required non-empty string field, naming the path in the failure (R1). */
function requireNonEmptyString(source: Record<string, unknown>, path: string): string {
  const value = source[keyOf(path)]
  if (value === undefined || value === null) {
    throw new LearningError('CONFIG_INVALID', `learning config ${path} is missing`)
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new LearningError('CONFIG_INVALID', `learning config ${path} must be a non-empty string`)
  }
  return value
}

/** Collects one header entry; header values are strings, with other primitives stringified. */
function collectHeader(key: string, value: unknown, headers: Record<string, string>, path: string): void {
  if (typeof value === 'string') {
    headers[key] = value
    return
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    headers[key] = String(value)
    return
  }
  throw new LearningError('CONFIG_INVALID', `learning config ${path}.${key} must be a header string`)
}

function collectHeaders(source: Record<string, unknown>, headers: Record<string, string>, path: string): void {
  for (const [key, value] of Object.entries(source)) collectHeader(key, value, headers, path)
}

/** Reads the `extends` target; present-but-invalid values are refused (R2). */
function extendsTargetOf(source: Record<string, unknown>, path: string): string | undefined {
  const target = source['extends']
  if (target === undefined || target === null) return undefined
  if (typeof target !== 'string' || target === '') {
    throw new LearningError('CONFIG_INVALID', `learning config ${path}.extends must name a profile`)
  }
  return target
}

/** Decodes one header table: the `{headers: {...}}` wrapper first, flat entries merged over it (R2). */
function parseProfileTable(raw: unknown, path: string): LearningProfileTable {
  if (raw === undefined || raw === null) {
    throw new LearningError('CONFIG_INVALID', `learning config ${path} is missing`)
  }
  const source = asRecord(raw)
  if (source === null) {
    throw new LearningError('CONFIG_INVALID', `learning config ${path} must be a JSON object`)
  }
  const headers: Record<string, string> = {}
  const wrapped = source['headers']
  if (wrapped !== undefined && wrapped !== null) {
    const wrappedRecord = asRecord(wrapped)
    if (wrappedRecord === null) {
      throw new LearningError('CONFIG_INVALID', `learning config ${path}.headers must be a JSON object`)
    }
    collectHeaders(wrappedRecord, headers, `${path}.headers`)
  }
  for (const [key, value] of Object.entries(source)) {
    if (key === 'headers' || key === 'extends') continue
    collectHeader(key, value, headers, path)
  }
  return { headers, extends: extendsTargetOf(source, path) }
}

/**
 * Validates and decodes the configuration text (specs/happylearning R1):
 * it must be a JSON object whose `urls` carry a non-empty `baseUrl` starting
 * with `http://` or `https://` (trailing slashes stripped) plus the three
 * read-interface URLs, whose `lessonType` carries both non-empty kind codes,
 * and whose `common` and `profiles` tables exist — with `personInfoPost`,
 * `portalGet` and `mainSiteGet` present. Any refusal is CONFIG_INVALID and
 * names the piece that is missing.
 */
export function parseLearningConfig(configJson: string): LearningConfig {
  let parsed: unknown
  try {
    parsed = JSON.parse(configJson) as unknown
  } catch {
    throw new LearningError('CONFIG_INVALID', 'learning config is not valid JSON')
  }
  const root = asRecord(parsed)
  if (root === null) {
    throw new LearningError('CONFIG_INVALID', 'learning config must be a JSON object')
  }
  const urls = requireObject(root, 'urls')
  const baseUrl = requireNonEmptyString(urls, 'urls.baseUrl')
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new LearningError('CONFIG_INVALID', 'learning config urls.baseUrl must start with http:// or https://')
  }
  const personInfo = requireNonEmptyString(urls, 'urls.personInfo')
  const lessonList = requireNonEmptyString(urls, 'urls.lessonList')
  const lessonInfo = requireNonEmptyString(urls, 'urls.lessonInfo')
  const lessonType = requireObject(root, 'lessonType')
  const majorSubject = requireNonEmptyString(lessonType, 'lessonType.MajorSubject')
  const electiveSubject = requireNonEmptyString(lessonType, 'lessonType.ElectiveSubject')
  const common = parseProfileTable(root['common'], 'common')
  const profilesSource = requireObject(root, 'profiles')
  const profiles: Record<string, LearningProfileTable> = {}
  for (const name of REQUIRED_PROFILES) {
    if (!(name in profilesSource)) {
      throw new LearningError('CONFIG_INVALID', `learning config profiles.${name} is missing`)
    }
  }
  for (const [name, raw] of Object.entries(profilesSource)) {
    profiles[name] = parseProfileTable(raw, `profiles.${name}`)
  }
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    urls: { personInfo, lessonList, lessonInfo },
    lessonType: { MajorSubject: majorSubject, ElectiveSubject: electiveSubject },
    common,
    profiles,
  }
}

/** Walks the `extends` chain from `name` to its root, refusing cycles and chains deeper than the cap (R2). */
function profileChain(config: LearningConfig, name: string): LearningProfileTable[] {
  const chain: LearningProfileTable[] = []
  const visited = new Set<string>()
  let current: string | undefined = name
  while (current !== undefined) {
    if (visited.has(current)) {
      throw new LearningError('CONFIG_INVALID', `learning config profile chain of ${name} is cyclic at ${current}`)
    }
    visited.add(current)
    const table: LearningProfileTable | undefined =
      current === 'common' ? config.common : config.profiles[current]
    if (table === undefined) {
      throw new LearningError('CONFIG_INVALID', `Unknown profile: ${current}`)
    }
    chain.push(table)
    if (chain.length > LEARNING_PROFILE_CHAIN_MAX_DEPTH) {
      throw new LearningError(
        'CONFIG_INVALID',
        `learning config profile chain of ${name} is deeper than ${LEARNING_PROFILE_CHAIN_MAX_DEPTH}`,
      )
    }
    current = table.extends
  }
  return chain
}

/**
 * Resolves one header profile (specs/happylearning R2/R3): merges the chain
 * inherited-first with the profile itself winning, drops the hop-by-hop
 * headers case-insensitively, adds the default `Accept` when no table in
 * the chain sets one, and appends the dynamic cookie and token headers last
 * so they override the profile's own values.
 */
export function resolveProfile(
  config: LearningConfig,
  name: string,
  dynamic: LearningDynamicHeaders,
): Record<string, string> {
  const chain = profileChain(config, name)
  const headers: Record<string, string> = {}
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const table = chain[index]
    if (table !== undefined) Object.assign(headers, table.headers)
  }
  for (const key of Object.keys(headers)) {
    if (HOP_BY_HOP.has(key.toLowerCase())) delete headers[key]
  }
  const hasAccept = Object.keys(headers).some((key) => key.toLowerCase() === 'accept')
  if (!hasAccept) headers['Accept'] = LEARNING_DEFAULT_ACCEPT
  Object.assign(headers, dynamic.tokenHeader)
  headers['Cookie'] = dynamic.cookie
  return headers
}
