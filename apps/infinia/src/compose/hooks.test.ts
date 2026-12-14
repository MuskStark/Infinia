import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeEach, describe, expect, it } from 'vitest'

import { FakeLogger } from '@infinia/v2-protocol'

import { HOOKS_FILE_NAME, loadHooksRuntime } from './hooks.js'

/**
 * Hook config loading (specs/hooks/SPEC.md E14, card C16): a valid
 * `hooks.json` yields one definition with schema defaults; a broken file
 * (bad JSON, schema violation, unreadable) yields no hooks and exactly one
 * warning; a missing file yields no hooks and NO log line.
 */

let root: string
let logger: FakeLogger

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

beforeEach(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  root = mkdtempSync(join(tmpdir(), 'infinia-hooks-'))
  logger = new FakeLogger()
})

describe('compose — hooks.json loading (E14)', () => {
  it('loads definitions with schema defaults (timeoutMs 60000, enabled true)', () => {
    writeFileSync(
      join(root, HOOKS_FILE_NAME),
      JSON.stringify({ hooks: [{ id: 'h1', event: 'PreToolUse', command: ['node', '-e', ''] }] }),
    )
    const runtime = loadHooksRuntime({ dataDir: root, logger })
    expect(runtime).toBeDefined()
    expect(runtime?.definitions).toHaveLength(1)
    expect(runtime?.definitions[0]).toMatchObject({ id: 'h1', event: 'PreToolUse', timeoutMs: 60_000, enabled: true })
    expect(runtime?.port).toBeDefined()
    expect(logger.entries).toEqual([])
  })

  it('a missing file is the normal unconfigured state: no hooks, no log', () => {
    expect(loadHooksRuntime({ dataDir: root, logger })).toBeUndefined()
    expect(logger.entries).toEqual([])
  })

  it('a broken JSON file degrades to no hooks with exactly one warning', () => {
    writeFileSync(join(root, HOOKS_FILE_NAME), '{ hooks: [')
    expect(loadHooksRuntime({ dataDir: root, logger })).toBeUndefined()
    expect(logger.entries.filter((entry) => entry.level === 'warn')).toHaveLength(1)
  })

  it('a schema-violating file (command as a shell string) degrades the same way', () => {
    writeFileSync(
      join(root, HOOKS_FILE_NAME),
      JSON.stringify({ hooks: [{ id: 'h1', event: 'PreToolUse', command: 'node -e ""' }] }),
    )
    expect(loadHooksRuntime({ dataDir: root, logger })).toBeUndefined()
    expect(logger.entries.filter((entry) => entry.level === 'warn')).toHaveLength(1)
    const warn = logger.entries.find((entry) => entry.level === 'warn')
    expect(warn?.message).toContain('schema')
  })

  it('an unreadable file warns instead of throwing', () => {
    // A directory in place of the file: readFileSync raises EISDIR (not ENOENT).
    mkdirSync(join(root, HOOKS_FILE_NAME))
    expect(loadHooksRuntime({ dataDir: root, logger })).toBeUndefined()
    expect(logger.entries.filter((entry) => entry.level === 'warn')).toHaveLength(1)
  })
})
