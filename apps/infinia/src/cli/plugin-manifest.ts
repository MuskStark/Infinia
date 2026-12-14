import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CliRuntimeError } from './serve.js'

/**
 * Plugin manifest types and shared grammar (card R4.1, spec specs/cli/SPEC.md
 * 清单 `plugin.json` 字段表). `validate.ts` judges field *content* rule by
 * rule (V1–V14) straight off the parsed JSON; this module carries the typed
 * contract plus the strict reader used after validation (build/package/dev)
 * and the shared grammar patterns.
 */

/** `mcpServers[]` item: stdio carries command/args/env, http/sse a url. */
export interface McpServerEntry {
  name: string
  transport: 'stdio' | 'http' | 'sse'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
}

/** `skills[]` item: one in-package directory holding `SKILL.md`. */
export interface SkillEntry {
  path: string
}

/** The paid-reservation `access` object (V15, specs/packages R20). */
export interface ManifestAccess {
  mode: 'free' | 'paid'
  price?: { currency: string; amount: number }
  trialDays?: number
}

/** The `plugin.json` contract; unknown top-level keys are rejected (V7). */
export interface PluginManifest {
  kind: string
  specVersion: number
  id: string
  name: string
  description: string
  version: string
  mcpServers?: McpServerEntry[]
  skills?: SkillEntry[]
  /** Paid reservation (specs/packages R20); absent = free. */
  access?: ManifestAccess
}

/** Package id grammar (D-5, rule V4): `app.infinia.` + lowercase slug. */
export const PLUGIN_ID_PATTERN = /^app\.infinia\.[a-z0-9][a-z0-9-]{0,62}$/

/** MCP server name grammar (rule V8). */
export const SERVER_NAME_PATTERN = /^[a-z0-9-]{1,64}$/

/** Version grammar (rule V6): SemVer three segments `X.Y.Z`. */
export const VERSION_PATTERN = /^\d+\.\d+\.\d+$/

/** Entry file extensions accepted for a stdio command (rules V9/V14). */
export const ENTRY_FILE_EXTENSIONS = ['.mjs', '.js', '.cjs'] as const

/** Structural guard: a plain JSON object (arrays are not objects here). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === 'string')
}

/** Narrows one mcpServers item or returns null on any type violation. */
function parseServerEntry(value: unknown): McpServerEntry | null {
  if (!isRecord(value) || typeof value['name'] !== 'string') return null
  const rawTransport = value['transport']
  if (rawTransport !== 'stdio' && rawTransport !== 'http' && rawTransport !== 'sse') return null
  const entry: McpServerEntry = { name: value['name'], transport: rawTransport }
  if (value['command'] !== undefined) {
    if (typeof value['command'] !== 'string') return null
    entry.command = value['command']
  }
  if (value['url'] !== undefined) {
    if (typeof value['url'] !== 'string') return null
    entry.url = value['url']
  }
  if (value['args'] !== undefined) {
    if (!Array.isArray(value['args']) || !value['args'].every((item) => typeof item === 'string')) return null
    entry.args = value['args']
  }
  if (value['env'] !== undefined) {
    if (!isStringRecord(value['env'])) return null
    entry.env = value['env']
  }
  return entry
}

/** Narrows one skills item or returns null. */
function parseSkillEntry(value: unknown): SkillEntry | null {
  if (!isRecord(value) || typeof value['path'] !== 'string') return null
  return { path: value['path'] }
}

/**
 * Narrows the paid-reservation `access` object (V15) or returns null on any
 * violation. Only runs after validation, so a null here mirrors the
 * manifest-level shape check.
 */
function parseAccess(value: unknown): ManifestAccess | null {
  if (!isRecord(value)) return null
  const mode = value['mode']
  if (mode !== 'free' && mode !== 'paid') return null
  const access: ManifestAccess = { mode }
  if (value['price'] !== undefined) {
    const price = value['price']
    if (!isRecord(price) || typeof price['currency'] !== 'string' || typeof price['amount'] !== 'number') return null
    access.price = { currency: price['currency'], amount: price['amount'] }
  }
  if (value['trialDays'] !== undefined) {
    if (typeof value['trialDays'] !== 'number') return null
    access.trialDays = value['trialDays']
  }
  return access
}

/**
 * Strictly narrows a parsed JSON value into a {@link PluginManifest} or
 * returns null on any missing field or type violation. Used *after*
 * validation (build/package/dev) where a null result is an internal error,
 * and by the `.ipk` reader (package.ts) as its installer-grade shape check.
 */
export function parseManifestObject(value: unknown): PluginManifest | null {
  if (!isRecord(value)) return null
  const kind = value['kind']
  const specVersion = value['specVersion']
  const id = value['id']
  const name = value['name']
  const description = value['description']
  const version = value['version']
  if (
    typeof kind !== 'string' ||
    typeof specVersion !== 'number' ||
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof description !== 'string' ||
    typeof version !== 'string'
  ) {
    return null
  }
  const manifest: PluginManifest = { kind, specVersion, id, name, description, version }
  if (value['mcpServers'] !== undefined) {
    if (!Array.isArray(value['mcpServers'])) return null
    const servers: McpServerEntry[] = []
    for (const item of value['mcpServers']) {
      const entry = parseServerEntry(item)
      if (entry === null) return null
      servers.push(entry)
    }
    manifest.mcpServers = servers
  }
  if (value['skills'] !== undefined) {
    if (!Array.isArray(value['skills'])) return null
    const skills: SkillEntry[] = []
    for (const item of value['skills']) {
      const entry = parseSkillEntry(item)
      if (entry === null) return null
      skills.push(entry)
    }
    manifest.skills = skills
  }
  if (value['access'] !== undefined) {
    const access = parseAccess(value['access'])
    if (access === null) return null
    manifest.access = access
  }
  return manifest
}

/**
 * Reads and strictly narrows `plugin.json`. Intended for the post-validation
 * steps (build/package/dev): a shape failure here is an internal error (the
 * validator should have caught it), surfaced as a runtime error (exit 2).
 */
export function readManifest(dir: string): PluginManifest {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')) as unknown
  } catch (error) {
    throw new CliRuntimeError(
      `cannot read plugin.json in ${JSON.stringify(dir)}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const manifest = parseManifestObject(parsed)
  if (manifest === null) {
    throw new CliRuntimeError(`plugin.json in ${JSON.stringify(dir)} does not match the manifest shape`)
  }
  return manifest
}

/**
 * True when a package-relative path stays inside the package root (rule V11):
 * no `..` segments, not absolute, not empty. Applies to `skills[].path` and to
 * stdio `command` entries alike — build copies files by these paths, so an
 * escape would write outside the normalized directory.
 */
export function isSafeRelativePath(path: string): boolean {
  if (path === '') return false
  if (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)) return false
  return !path.split(/[\\/]/).includes('..')
}
