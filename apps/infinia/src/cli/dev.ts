import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { defaultDataDir } from '../compose/env.js'
import { readManifest } from './plugin-manifest.js'
import { CliRuntimeError, CliUsageError, parseCommandArgs } from './serve.js'
import type { CliIo } from './serve.js'
import { buildNormalized } from './build.js'
import { hasErrors, printDiagnostics, validatePlugin } from './validate.js'

/**
 * `infinia dev <dir>` (card R4.1, spec specs/cli/SPEC.md R10 + the
 * 2026-12-03 note, example E14): validate, build the normalized dist, then
 * register the directory in `<dataDir>/packages/dev.json` (atomic write,
 * same id overwrites in place, other ids append, `--remove <id>` deletes a
 * single entry). Host-side consumption: `serve` feeds the registered
 * directories into the skill scan as development sources; MCP dev loading
 * stays registration-only until R2.10.
 */

export interface DevRegistration {
  id: string
  path: string
}

interface DevRegistryFile {
  version: number
  devPlugins: DevRegistration[]
}

const REGISTRY_VERSION = 1

/** `<dataDir>/packages/dev.json` — the development plugin registry. */
export function devRegistryPath(dataDir: string): string {
  return join(dataDir, 'packages', 'dev.json')
}

/**
 * Reads the registrations; a missing file is the empty registry. A file that
 * exists but is unreadable or has the wrong shape is a runtime error — the
 * registry is never silently clobbered.
 */
export function readDevRegistrations(dataDir: string): DevRegistration[] {
  let raw: string
  try {
    raw = readFileSync(devRegistryPath(dataDir), 'utf8')
  } catch {
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    throw new CliRuntimeError(`the dev registry ${devRegistryPath(dataDir)} is not valid JSON`)
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== REGISTRY_VERSION ||
    !Array.isArray((parsed as { devPlugins?: unknown }).devPlugins)
  ) {
    throw new CliRuntimeError(`the dev registry ${devRegistryPath(dataDir)} has an unexpected shape`)
  }
  const devPlugins = (parsed as { devPlugins: unknown[] }).devPlugins
  const registrations: DevRegistration[] = []
  for (const item of devPlugins) {
    if (
      typeof item !== 'object' ||
      item === null ||
      typeof (item as { id?: unknown }).id !== 'string' ||
      typeof (item as { path?: unknown }).path !== 'string'
    ) {
      throw new CliRuntimeError(`the dev registry ${devRegistryPath(dataDir)} has an invalid entry`)
    }
    registrations.push({ id: (item as { id: string }).id, path: (item as { path: string }).path })
  }
  return registrations
}

/** Atomic registry write: temporary file first, then rename over the target. */
function writeRegistry(dataDir: string, devPlugins: readonly DevRegistration[]): void {
  const target = devRegistryPath(dataDir)
  const temporary = `${target}.tmp`
  const serialized = `${JSON.stringify({ version: REGISTRY_VERSION, devPlugins }, null, 2)}\n`
  try {
    mkdirSync(join(dataDir, 'packages'), { recursive: true })
    writeFileSync(temporary, serialized)
    renameSync(temporary, target)
  } catch (error) {
    // A failed write must not leave the temporary file behind for the next
    // run to trip over (〔2026-12-13 补 · 代码审查〕); the existing registry
    // is untouched because the rename never happened.
    rmSync(temporary, { force: true })
    throw new CliRuntimeError(`cannot write ${JSON.stringify(target)}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The `infinia dev <dir> [--data-dir <dir>] [--remove <id>]` command. */
export async function runDev(argv: readonly string[], io: CliIo, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const parsed = parseCommandArgs(argv, {
    'data-dir': { type: 'string' },
    remove: { type: 'string' },
  }, 'dev')
  const dataDir = typeof parsed.values['data-dir'] === 'string' ? parsed.values['data-dir'] : defaultDataDir(env)
  const removeId = typeof parsed.values['remove'] === 'string' ? parsed.values['remove'] : undefined

  if (removeId !== undefined) {
    // --remove works on the registry alone; no plugin directory is needed.
    const existing = readDevRegistrations(dataDir)
    const kept = existing.filter((registration) => registration.id !== removeId)
    if (kept.length === existing.length) {
      throw new CliUsageError(`no dev plugin with id ${JSON.stringify(removeId)} is registered`)
    }
    writeRegistry(dataDir, kept)
    io.out(`removed dev plugin ${removeId}`)
    return 0
  }

  const dir = parsed.positionals[0]
  if (dir === undefined || dir === '') {
    throw new CliUsageError('dev takes exactly one <dir> directory argument (or --remove <id>)')
  }
  if (parsed.positionals.length > 1) {
    throw new CliUsageError('too many positional arguments')
  }
  // R10: validation must pass before anything is built or registered.
  const diagnostics = validatePlugin(dir)
  if (hasErrors(diagnostics)) {
    printDiagnostics(diagnostics, io)
    return 1
  }
  // 2026-12-03 note on R10: build the normalized dist so the development
  // host can run the built entry products directly.
  buildNormalized(dir, join(dir, 'dist'), false, io)
  const manifest = readManifest(dir)
  const path = resolve(dir)
  const existing = readDevRegistrations(dataDir)
  const next: DevRegistration[] = []
  let placed = false
  for (const registration of existing) {
    if (registration.id === manifest.id) {
      next.push({ id: manifest.id, path }) // same id overwrites in place (E14)
      placed = true
    } else {
      next.push(registration)
    }
  }
  if (!placed) next.push({ id: manifest.id, path })
  writeRegistry(dataDir, next)
  io.out(`registered dev plugin ${manifest.id} at ${path}`)
  return 0
}
