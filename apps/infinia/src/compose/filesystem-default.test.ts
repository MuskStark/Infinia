import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { afterAll, describe, expect, it } from 'vitest'

import { FakeLogger } from '@infinia/v2-protocol'

import { createFilesystemDefaultDirectory, filesystemDefaultDirectoryPath } from './filesystem-default.js'

/**
 * E33 (specs/mcp R36, card R9.8) — where the host puts the filesystem
 * server's default directory: a source checkout keeps it inside the checkout
 * (`<repo>/.infinia`, the per-project Infinia directory), a packaged build
 * uses `~/.infinia/infiniaProject`. The directory is created on first use
 * only, so a user without such a server never gets one.
 */

const roots: string[] = []

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-filesystem-default-'))
  roots.push(dir)
  return dir
}

/** A source checkout: `apps/infinia/src` exists; this module's place in a built tree. */
function checkout(): { root: string; moduleUrl: string } {
  const root = tempDir()
  mkdirSync(join(root, 'apps', 'infinia', 'src'), { recursive: true })
  const moduleUrl = pathToFileURL(join(root, 'apps', 'infinia', 'dist', 'compose', 'filesystem-default.js')).href
  return { root, moduleUrl }
}

describe('filesystemDefaultDirectoryPath (R36)', () => {
  it('a source checkout keeps the directory inside the checkout', () => {
    const { root, moduleUrl } = checkout()
    const home = join(root, 'home')
    expect(filesystemDefaultDirectoryPath({ moduleUrl, home })).toBe(join(root, '.infinia'))
  })

  it('a packaged layout (no apps/infinia/src four levels up) uses the home directory', () => {
    const root = tempDir()
    mkdirSync(join(root, 'resources', 'infinia-host', 'dist', 'compose'), { recursive: true })
    const moduleUrl = pathToFileURL(join(root, 'resources', 'infinia-host', 'dist', 'compose', 'filesystem-default.js')).href
    const home = join(root, 'home')
    expect(filesystemDefaultDirectoryPath({ moduleUrl, home })).toBe(join(home, '.infinia', 'infiniaProject'))
  })

  it('this module really sits four levels below the repository root', () => {
    const expected = fileURLToPath(new URL('../../../../.infinia', import.meta.url))
    expect(filesystemDefaultDirectoryPath({ moduleUrl: import.meta.url, home: '/home/someone' })).toBe(expected)
    expect(existsSync(fileURLToPath(new URL('../../../../apps/infinia/src', import.meta.url)))).toBe(true)
  })
})

describe('createFilesystemDefaultDirectory (R36)', () => {
  it('creates nothing until asked, then the directory exactly once per call (idempotent)', () => {
    const { root, moduleUrl } = checkout()
    const home = join(root, 'home')
    const logger = new FakeLogger()
    const directory = createFilesystemDefaultDirectory({ moduleUrl, home, logger })
    expect(existsSync(join(root, '.infinia'))).toBe(false)
    expect(existsSync(join(home, '.infinia'))).toBe(false)
    expect(directory()).toBe(join(root, '.infinia'))
    expect(existsSync(join(root, '.infinia'))).toBe(true)
    expect(directory()).toBe(join(root, '.infinia'))
    expect(existsSync(join(home, '.infinia'))).toBe(false)
  })

  it('creates the whole path of the production directory', () => {
    const root = tempDir()
    mkdirSync(join(root, 'resources', 'infinia-host', 'dist', 'compose'), { recursive: true })
    const moduleUrl = pathToFileURL(join(root, 'resources', 'infinia-host', 'dist', 'compose', 'filesystem-default.js')).href
    const home = join(root, 'home')
    expect(createFilesystemDefaultDirectory({ moduleUrl, home, logger: new FakeLogger() })()).toBe(
      join(home, '.infinia', 'infiniaProject'),
    )
    expect(existsSync(join(home, '.infinia', 'infiniaProject'))).toBe(true)
  })

  it('answers null, with a warning, each time the directory cannot be created', () => {
    const root = tempDir()
    mkdirSync(join(root, 'resources', 'infinia-host', 'dist', 'compose'), { recursive: true })
    const moduleUrl = pathToFileURL(join(root, 'resources', 'infinia-host', 'dist', 'compose', 'filesystem-default.js')).href
    // The home directory is a regular file: nothing can be created below it.
    const home = join(root, 'not-a-directory')
    writeFileSync(home, '')
    const logger = new FakeLogger()
    const directory = createFilesystemDefaultDirectory({ moduleUrl, home, logger })
    expect(directory()).toBeNull()
    expect(directory()).toBeNull()
    const warnings = logger.entries.filter((entry) => entry.level === 'warn')
    expect(warnings).toHaveLength(2)
  })
})
