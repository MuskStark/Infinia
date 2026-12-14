import { readFileSync, statSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { join } from 'node:path'

import { parseSkillManifest } from '@infinia/v2-agent'

import {
  ENTRY_FILE_EXTENSIONS,
  SERVER_NAME_PATTERN,
  VERSION_PATTERN,
  isRecord,
  isSafeRelativePath,
} from './plugin-manifest.js'
import { CliRuntimeError, CliUsageError, parseCommandArgs } from './serve.js'
import type { CliIo } from './serve.js'

/**
 * `infinia validate` (card R4.1, spec specs/cli/SPEC.md R6/R7): the diagnostic
 * model and the rule table V1–V14. Diagnostics are line-JSON on stdout
 * (`{level, path, code, message}`), a single `ok` line when empty; any
 * error-level finding exits 1, an unreadable directory or manifest is a
 * runtime error (exit 2). `build`, `package` and `dev` reuse
 * {@link validatePlugin} unchanged (R8).
 */

export interface Diagnostic {
  level: 'error' | 'warn'
  path: string
  code: string
  message: string
}

function diagnostic(level: 'error' | 'warn', path: string, code: string, message: string): Diagnostic {
  return { level, path, code, message }
}

/** Whether any diagnostic is error-level (warn findings keep exit code 0). */
export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((item) => item.level === 'error')
}

/**
 * Validates one plugin source directory against the full rule table. Throws
 * {@link CliRuntimeError} when the manifest file cannot be read (spec 状态机:
 * exit code 2); every content problem comes back as a diagnostic instead.
 */
export function validatePlugin(dir: string): Diagnostic[] {
  let raw: string
  try {
    raw = readFileSync(join(dir, 'plugin.json'), 'utf8')
  } catch (error) {
    throw new CliRuntimeError(
      `cannot read the plugin directory ${JSON.stringify(dir)}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  // V1 — the manifest must parse as a single JSON object.
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return [diagnostic('error', 'plugin.json', 'MANIFEST_PARSE', `plugin.json is not valid JSON: ${reason}`)]
  }
  if (!isRecord(parsed)) {
    return [diagnostic('error', 'plugin.json', 'MANIFEST_PARSE', 'plugin.json must contain a single JSON object')]
  }

  const diagnostics: Diagnostic[] = []
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(parsed, key)
  const valueOf = (key: string): unknown => parsed[key]

  // V2 — kind literal.
  const kind = valueOf('kind')
  if (!has('kind') || kind !== 'infinia-plugin') {
    diagnostics.push(diagnostic('error', 'plugin.json#kind', 'KIND_MISMATCH', `kind must be exactly "infinia-plugin", got ${JSON.stringify(kind)}`))
  }
  // V3 — specVersion.
  const specVersion = valueOf('specVersion')
  if (!has('specVersion')) {
    diagnostics.push(diagnostic('error', 'plugin.json#specVersion', 'SPEC_MISSING', 'specVersion is missing; the only supported value is 1'))
  } else if (specVersion !== 1) {
    diagnostics.push(diagnostic('error', 'plugin.json#specVersion', 'SPEC_UNSUPPORTED', `specVersion ${JSON.stringify(specVersion)} is not supported; the only supported value is 1`))
  }
  // V4 — id prefix, then syntax.
  const id = valueOf('id')
  if (!has('id') || typeof id !== 'string' || id === '') {
    diagnostics.push(diagnostic('error', 'plugin.json#id', 'ID_SYNTAX', 'id is missing and must be an "app.infinia." slug'))
  } else if (!id.startsWith('app.infinia.')) {
    diagnostics.push(diagnostic('error', 'plugin.json#id', 'ID_PREFIX', `id must start with the prefix "app.infinia.", got ${JSON.stringify(id)}`))
  } else if (!/^app\.infinia\.[a-z0-9][a-z0-9-]{0,62}$/.test(id)) {
    diagnostics.push(diagnostic('error', 'plugin.json#id', 'ID_SYNTAX', `id must match /^app\\.infinia\\.[a-z0-9][a-z0-9-]{0,62}$/, got ${JSON.stringify(id)}`))
  }
  // V5 — name/description bounds (1–80 / 1–200 characters after trim).
  checkTextField(parsed, 'name', 80, 'NAME_EMPTY', 'NAME_TOO_LONG', diagnostics)
  checkTextField(parsed, 'description', 200, 'DESC_EMPTY', 'DESC_TOO_LONG', diagnostics)
  // V6 — version.
  const version = valueOf('version')
  if (!has('version')) {
    diagnostics.push(diagnostic('error', 'plugin.json#version', 'VERSION_MISSING', 'version is missing; use a SemVer X.Y.Z string'))
  } else if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    diagnostics.push(diagnostic('error', 'plugin.json#version', 'VERSION_INVALID', `version must be a SemVer X.Y.Z string, got ${JSON.stringify(version)}`))
  }
  // V7 — unknown top-level keys (access is the one reserved optional field,
  // specs/packages R20 〔2026-12-13 补 · 付费预留〕).
  for (const key of Object.keys(parsed)) {
    if (!['kind', 'specVersion', 'id', 'name', 'description', 'version', 'mcpServers', 'skills', 'access'].includes(key)) {
      diagnostics.push(diagnostic('error', `plugin.json#${key}`, 'UNKNOWN_FIELD', `unknown top-level field ${JSON.stringify(key)}`))
    }
  }
  // V15 — the access shape (paid reservation, specs/packages R20).
  validateAccess(parsed, has, valueOf, diagnostics)

  // V8/V9/V12/V14 — mcpServers items.
  const servers = valueOf('mcpServers')
  if (has('mcpServers') && !Array.isArray(servers)) {
    diagnostics.push(diagnostic('error', 'plugin.json#mcpServers', 'TYPE_MISMATCH', 'mcpServers must be an array'))
  } else if (Array.isArray(servers)) {
    validateServers(dir, servers, diagnostics)
  }
  // V10/V11/V12 — skills items.
  const skills = valueOf('skills')
  if (has('skills') && !Array.isArray(skills)) {
    diagnostics.push(diagnostic('error', 'plugin.json#skills', 'TYPE_MISMATCH', 'skills must be an array'))
  } else if (Array.isArray(skills)) {
    validateSkills(dir, skills, diagnostics)
  }

  // V13 — an empty plugin is a warn, not an error (the exit code stays 0).
  const serversEmpty = !has('mcpServers') || (Array.isArray(servers) && servers.length === 0)
  const skillsEmpty = !has('skills') || (Array.isArray(skills) && skills.length === 0)
  if (serversEmpty && skillsEmpty) {
    diagnostics.push(diagnostic('warn', 'plugin.json', 'EMPTY_PLUGIN', 'the plugin declares no mcpServers and no skills'))
  }
  return diagnostics
}

/** V5 for one required string field: presence, emptiness and max length. */
function checkTextField(
  parsed: Record<string, unknown>,
  key: string,
  max: number,
  emptyCode: string,
  tooLongCode: string,
  diagnostics: Diagnostic[],
): void {
  const value = parsed[key]
  if (!Object.prototype.hasOwnProperty.call(parsed, key) || typeof value !== 'string') {
    diagnostics.push(diagnostic('error', `plugin.json#${key}`, 'TYPE_MISMATCH', `${key} must be a string`))
    return
  }
  const trimmed = value.trim()
  if (trimmed === '') {
    diagnostics.push(diagnostic('error', `plugin.json#${key}`, emptyCode, `${key} must not be empty`))
  } else if (trimmed.length > max) {
    diagnostics.push(diagnostic('error', `plugin.json#${key}`, tooLongCode, `${key} must be at most ${String(max)} characters, got ${String(trimmed.length)}`))
  }
}

/**
 * V15 — the paid-reservation `access` object (specs/cli V15, specs/packages
 * R20 〔2026-12-13 补 · 付费预留〕). Strict keys; `mode` is required with the
 * `free` / `paid` enum; the price and trial fields only validate their own
 * shapes. Absent `access` never produces a diagnostic.
 */
function validateAccess(
  parsed: Record<string, unknown>,
  has: (key: string) => boolean,
  valueOf: (key: string) => unknown,
  diagnostics: Diagnostic[],
): void {
  if (!has('access')) return
  const access = valueOf('access')
  const where = 'plugin.json#access'
  if (!isRecord(access)) {
    diagnostics.push(diagnostic('error', where, 'TYPE_MISMATCH', 'access must be an object'))
    return
  }
  const mode = access['mode']
  if (mode !== 'free' && mode !== 'paid') {
    diagnostics.push(diagnostic('error', `${where}.mode`, 'ACCESS_MODE', `access.mode must be "free" or "paid", got ${JSON.stringify(mode)}`))
  }
  for (const key of Object.keys(access)) {
    if (!['mode', 'price', 'trialDays'].includes(key)) {
      diagnostics.push(diagnostic('error', `${where}.${key}`, 'ACCESS_FIELD', `unknown access field ${JSON.stringify(key)}`))
    }
  }
  const price = access['price']
  if (price !== undefined) {
    const priceWhere = `${where}.price`
    if (!isRecord(price)) {
      diagnostics.push(diagnostic('error', priceWhere, 'TYPE_MISMATCH', 'access.price must be an object'))
    } else {
      const currency = price['currency']
      if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
        diagnostics.push(diagnostic('error', `${priceWhere}.currency`, 'ACCESS_CURRENCY', `access.price.currency must be three uppercase letters, got ${JSON.stringify(currency)}`))
      }
      const amount = price['amount']
      if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0) {
        diagnostics.push(diagnostic('error', `${priceWhere}.amount`, 'ACCESS_AMOUNT', `access.price.amount must be a non-negative integer, got ${JSON.stringify(amount)}`))
      }
      for (const key of Object.keys(price)) {
        if (!['currency', 'amount'].includes(key)) {
          diagnostics.push(diagnostic('error', `${priceWhere}.${key}`, 'ACCESS_FIELD', `unknown access.price field ${JSON.stringify(key)}`))
        }
      }
    }
  }
  const trialDays = access['trialDays']
  if (trialDays !== undefined) {
    if (typeof trialDays !== 'number' || !Number.isInteger(trialDays) || trialDays < 1 || trialDays > 365) {
      diagnostics.push(diagnostic('error', `${where}.trialDays`, 'ACCESS_TRIAL', `access.trialDays must be an integer between 1 and 365, got ${JSON.stringify(trialDays)}`))
    }
    if (mode === 'free') {
      diagnostics.push(diagnostic('error', `${where}.trialDays`, 'ACCESS_FREE_TRIAL', 'access.trialDays only applies to a paid package'))
    }
  }
}

/** Rules V8/V9/V12/V14 for the mcpServers array. */
function validateServers(dir: string, servers: readonly unknown[], diagnostics: Diagnostic[]): void {
  const seen = new Map<string, number>()
  servers.forEach((item, index) => {
    const where = `plugin.json#mcpServers[${String(index)}]`
    if (!isRecord(item)) {
      diagnostics.push(diagnostic('error', where, 'TYPE_MISMATCH', 'each mcpServers item must be an object'))
      return
    }
    const name = item['name']
    if (!isRecord(item) || typeof name !== 'string') {
      diagnostics.push(diagnostic('error', `${where}.name`, 'TYPE_MISMATCH', 'mcpServers name must be a string'))
      return
    }
    // V8 — grammar first, then uniqueness against earlier items.
    if (!SERVER_NAME_PATTERN.test(name)) {
      diagnostics.push(diagnostic('error', `${where}.name`, 'SERVER_NAME_SYNTAX', `server name must match ${String(SERVER_NAME_PATTERN)}, got ${JSON.stringify(name)}`))
    } else if (seen.has(name)) {
      diagnostics.push(diagnostic('error', `${where}.name`, 'DUP_SERVER', `server name ${JSON.stringify(name)} is already used by mcpServers[${String(seen.get(name))}]`))
    } else {
      seen.set(name, index)
    }
    // V12 — transport enum decides which entry rules apply.
    const transport = item['transport']
    if (transport !== 'stdio' && transport !== 'http' && transport !== 'sse') {
      diagnostics.push(diagnostic('error', `${where}.transport`, 'TYPE_MISMATCH', `transport must be one of stdio/http/sse, got ${JSON.stringify(transport)}`))
      return
    }
    if (transport === 'stdio') {
      validateStdioEntry(dir, where, item, diagnostics)
    } else {
      validateUrlEntry(where, item, diagnostics)
    }
  })
}

/** Rules V9/V11/V12/V14 for one stdio entry. */
function validateStdioEntry(dir: string, where: string, item: Record<string, unknown>, diagnostics: Diagnostic[]): void {
  const command = item['command']
  if (!Object.prototype.hasOwnProperty.call(item, 'command')) {
    diagnostics.push(diagnostic('error', `${where}.command`, 'ENTRY_MISSING', 'a stdio mcpServers entry requires a command pointing at the entry file'))
    return
  }
  if (typeof command !== 'string') {
    diagnostics.push(diagnostic('error', `${where}.command`, 'TYPE_MISMATCH', 'command must be a string path relative to the package root'))
    return
  }
  const args = item['args']
  if (args !== undefined && (!Array.isArray(args) || !args.every((value) => typeof value === 'string'))) {
    diagnostics.push(diagnostic('error', `${where}.args`, 'TYPE_MISMATCH', 'args must be an array of strings'))
  }
  const env = item['env']
  if (env !== undefined && !isStringRecord(env)) {
    diagnostics.push(diagnostic('error', `${where}.env`, 'TYPE_MISMATCH', 'env must be an object of string to string'))
  }
  // V11 — build copies the entry by this path, so an escape must be refused
  // before any file is touched.
  if (!isSafeRelativePath(command)) {
    diagnostics.push(diagnostic('error', `${where}.command`, 'PATH_ESCAPE', `command must stay inside the package root, got ${JSON.stringify(command)}`))
    return
  }
  let stats
  try {
    stats = statSync(join(dir, command))
  } catch {
    diagnostics.push(diagnostic('error', `${where}.command`, 'ENTRY_NOT_FOUND', `entry file ${JSON.stringify(command)} does not exist in the package`))
    return
  }
  if (!stats.isFile()) {
    diagnostics.push(diagnostic('error', `${where}.command`, 'ENTRY_TYPE', `entry ${JSON.stringify(command)} is not a regular file`))
    return
  }
  // V14 — .mjs/.js/.cjs by extension, or an executable bit on the file.
  const lower = command.toLowerCase()
  const byExtension = ENTRY_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension))
  const executable = (stats.mode & 0o111) !== 0
  if (!byExtension && !executable) {
    diagnostics.push(diagnostic('error', `${where}.command`, 'ENTRY_TYPE', `entry ${JSON.stringify(command)} must be a .mjs/.js/.cjs file or carry an executable bit`))
  }
}

/** Rule V9 for http/sse entries. */
function validateUrlEntry(where: string, item: Record<string, unknown>, diagnostics: Diagnostic[]): void {
  const url = item['url']
  if (!Object.prototype.hasOwnProperty.call(item, 'url')) {
    diagnostics.push(diagnostic('error', `${where}.url`, 'URL_MISSING', 'a http/sse mcpServers entry requires a url'))
    return
  }
  if (typeof url !== 'string') {
    diagnostics.push(diagnostic('error', `${where}.url`, 'TYPE_MISMATCH', 'url must be a string'))
    return
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    diagnostics.push(diagnostic('error', `${where}.url`, 'URL_SCHEME', `url must be an absolute http/https address, got ${JSON.stringify(url)}`))
    return
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    diagnostics.push(diagnostic('error', `${where}.url`, 'URL_SCHEME', `url must be an absolute http/https address, got the scheme ${JSON.stringify(parsed.protocol)}`))
  }
}

/** Rules V10/V11/V12 for the skills array. */
function validateSkills(dir: string, skills: readonly unknown[], diagnostics: Diagnostic[]): void {
  skills.forEach((item, index) => {
    const where = `plugin.json#skills[${String(index)}]`
    if (!isRecord(item)) {
      diagnostics.push(diagnostic('error', where, 'TYPE_MISMATCH', 'each skills item must be an object with a path'))
      return
    }
    const path = item['path']
    if (typeof path !== 'string') {
      diagnostics.push(diagnostic('error', `${where}.path`, 'TYPE_MISMATCH', 'skills path must be a string relative to the package root'))
      return
    }
    // V11 — escapes are diagnosed without touching the filesystem (E8).
    if (!isSafeRelativePath(path)) {
      diagnostics.push(diagnostic('error', `${where}.path`, 'PATH_ESCAPE', `skills path must stay inside the package root, got ${JSON.stringify(path)}`))
      return
    }
    let stats
    try {
      stats = statSync(join(dir, path))
    } catch {
      diagnostics.push(diagnostic('error', `${where}.path`, 'SKILL_DIR_MISSING', `skill directory ${JSON.stringify(path)} does not exist in the package`))
      return
    }
    if (!stats.isDirectory()) {
      diagnostics.push(diagnostic('error', `${where}.path`, 'SKILL_DIR_MISSING', `skill path ${JSON.stringify(path)} is not a directory`))
      return
    }
    // V10 — the SKILL.md must pass the S-08 R3 manifest parser.
    let content: string
    try {
      content = readFileSync(join(dir, path, 'SKILL.md'), 'utf8')
    } catch {
      diagnostics.push(diagnostic('error', `${path}/SKILL.md`, 'SKILL_MANIFEST_INVALID', `skill directory ${JSON.stringify(path)} has no readable SKILL.md`))
      return
    }
    const parsed = parseSkillManifest(content)
    if (!parsed.ok) {
      diagnostics.push(diagnostic('error', `${path}/SKILL.md`, 'SKILL_MANIFEST_INVALID', parsed.reason))
    }
  })
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === 'string')
}

/** Prints the diagnostics as line-JSON, or the single `ok` line (R6). */
export function printDiagnostics(diagnostics: readonly Diagnostic[], io: CliIo): void {
  if (diagnostics.length === 0) {
    io.out('ok')
    return
  }
  for (const item of diagnostics) {
    io.out(JSON.stringify(item))
  }
}

/** The `infinia validate <dir>` command: print, then map to the exit code. */
export function runValidate(argv: readonly string[], io: CliIo): number {
  const parsed = parseCommandArgs(argv, {}, 'validate')
  if (parsed.positionals.length !== 1) {
    throw new CliUsageError('validate takes exactly one <dir> directory argument')
  }
  const dir = parsed.positionals[0] ?? ''
  const diagnostics = validatePlugin(dir)
  printDiagnostics(diagnostics, io)
  return hasErrors(diagnostics) ? 1 : 0
}
