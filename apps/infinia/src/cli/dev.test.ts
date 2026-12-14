import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { captureIo } from './test-io.js'

import { CliRuntimeError, CliUsageError } from './serve.js'
import { devRegistryPath, readDevRegistrations, runDev } from './dev.js'

/**
 * `infinia dev` (spec specs/cli/SPEC.md R10 + the 2026-12-03 note, example
 * E14): validate → build → atomic registration into
 * `<dataDir>/packages/dev.json`; same id overwrites, other ids append,
 * `--remove` deletes a single entry.
 */

const FIXTURES = join(import.meta.dirname, '__fixtures__')

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-dev-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

function pluginDir(name = 'plugin'): string {
  const dir = join(tmp, name)
  cpSync(join(FIXTURES, 'v1-valid'), dir, { recursive: true })
  return dir
}

function registry(): { version: number; devPlugins: Array<{ id: string; path: string }> } {
  return JSON.parse(readFileSync(devRegistryPath(tmp), 'utf8')) as { version: number; devPlugins: Array<{ id: string; path: string }> }
}

describe('dev — registration (E14)', () => {
  it('validates, builds dist and writes the registration atomically', async () => {
    const dir = pluginDir()
    const io = captureIo()
    expect(await runDev(['dev', dir, '--data-dir', tmp], io)).toBe(0)
    expect(existsSync(join(dir, 'dist', 'plugin.json'))).toBe(true)
    const file = registry()
    expect(file).toEqual({ version: 1, devPlugins: [{ id: 'app.infinia.fixture', path: dir }] })
    // Atomic write: no temporary file residue next to dev.json.
    expect(readdirSync(join(tmp, 'packages')).some((name) => name.endsWith('.tmp'))).toBe(false)
    expect(io.lines).toEqual([`registered dev plugin app.infinia.fixture at ${dir}`])
  })

  it('a failing validation exits 1 and leaves no dev.json', async () => {
    const dir = join(tmp, 'broken')
    cpSync(join(FIXTURES, 'v6-version-invalid'), dir, { recursive: true })
    expect(await runDev(['dev', dir, '--data-dir', tmp], captureIo())).toBe(1)
    expect(existsSync(devRegistryPath(tmp))).toBe(false)
  })

  it('overwrites the same id in place and appends other ids', async () => {
    const first = pluginDir('first')
    const second = pluginDir('second')
    await runDev(['dev', first, '--data-dir', tmp], captureIo())
    const other = join(tmp, 'other')
    cpSync(join(FIXTURES, 'v1-valid'), other, { recursive: true })
    writeFileSync(
      join(other, 'plugin.json'),
      readFileSync(join(FIXTURES, 'v1-valid', 'plugin.json'), 'utf8').replace('app.infinia.fixture', 'app.infinia.other'),
    )
    await runDev(['dev', other, '--data-dir', tmp], captureIo())
    await runDev(['dev', second, '--data-dir', tmp], captureIo())
    const file = registry()
    expect(file.devPlugins).toEqual([
      { id: 'app.infinia.fixture', path: second },
      { id: 'app.infinia.other', path: other },
    ])
  })

  it('--remove deletes only the named entry', async () => {
    const dir = pluginDir()
    await runDev(['dev', dir, '--data-dir', tmp], captureIo())
    const other = join(tmp, 'other')
    cpSync(join(FIXTURES, 'v1-valid'), other, { recursive: true })
    writeFileSync(
      join(other, 'plugin.json'),
      readFileSync(join(FIXTURES, 'v1-valid', 'plugin.json'), 'utf8').replace('app.infinia.fixture', 'app.infinia.other'),
    )
    await runDev(['dev', other, '--data-dir', tmp], captureIo())
    const io = captureIo()
    expect(await runDev(['dev', '--remove', 'app.infinia.fixture', '--data-dir', tmp], io)).toBe(0)
    expect(io.lines).toEqual(['removed dev plugin app.infinia.fixture'])
    const file = registry()
    expect(file.devPlugins).toHaveLength(1)
    expect(file.devPlugins[0]).toEqual({ id: 'app.infinia.other', path: other })
  })

  it('--remove of an unknown id is a usage error', async () => {
    await expect(runDev(['dev', '--remove', 'app.infinia.nope', '--data-dir', tmp], captureIo())).rejects.toThrow(
      CliUsageError,
    )
  })

  it('leaves no temporary file and keeps the registry when the write fails', async () => {
    const dir = pluginDir()
    await runDev(['dev', dir, '--data-dir', tmp], captureIo())
    const before = readFileSync(devRegistryPath(tmp), 'utf8')
    // A directory in the place of the registry makes the rename fail.
    rmSync(devRegistryPath(tmp))
    mkdirSync(devRegistryPath(tmp))
    await expect(runDev(['dev', dir, '--data-dir', tmp], captureIo())).rejects.toThrow(CliRuntimeError)
    expect(existsSync(`${devRegistryPath(tmp)}.tmp`)).toBe(false)
    rmSync(devRegistryPath(tmp), { recursive: true })
    writeFileSync(devRegistryPath(tmp), before)
    expect(readDevRegistrations(tmp)).toEqual([{ id: 'app.infinia.fixture', path: dir }])
  })

  it('a corrupt dev registry is a runtime error, never silently clobbered', async () => {
    mkdirSync(join(tmp, 'packages'), { recursive: true })
    writeFileSync(devRegistryPath(tmp), '{ broken')
    await expect(runDev(['dev', '--remove', 'app.infinia.fixture', '--data-dir', tmp], captureIo())).rejects.toThrow(
      CliRuntimeError,
    )
  })
})

describe('dev — registry reads', () => {
  it('a missing dev.json reads as an empty registration list', () => {
    expect(readDevRegistrations(tmp)).toEqual([])
  })

  it('reads plugin paths in file order', async () => {
    const dir = pluginDir()
    await runDev(['dev', dir, '--data-dir', tmp], captureIo())
    expect(readDevRegistrations(tmp)).toEqual([{ id: 'app.infinia.fixture', path: dir }])
  })
})
