import { cpSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { captureIo } from './test-io.js'

import { FakeLogger } from '@infinia/v2-protocol'
import { createNodeFsPort } from '@infinia/v2-adapters'
import { SkillService } from '@infinia/v2-agent'

import { applyDevSkillRoots, CliRuntimeError, CliSigint, CliUsageError, exitCodeFor, nodeIo } from './serve.js'
import { runCli } from '../cli.js'
import { runDev } from './dev.js'
import { runInit } from './init.js'

/**
 * Command dispatch (spec specs/cli/SPEC.md R2 + the exit-code table): unknown
 * commands answer with the E15 usage lines and exit 1, runtime failures exit
 * 2, a SIGINT during init's interactive questions exits 130, and the dev
 * registration feeds serve's skill scan as a development source (R10 note).
 */

const FIXTURES = join(import.meta.dirname, '__fixtures__')

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-dispatch-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('dispatch — usage and exit codes', () => {
  it('E15: an unknown command prints the two usage lines on stderr and exits 1', async () => {
    const io = captureIo()
    expect(await runCli(['pluign'], { INFINIA_TOKEN: 't' }, io)).toBe(1)
    expect(io.errors[0]).toContain('infinia: unknown command "pluign"')
    expect(io.errors.join('\n')).toContain('usage: infinia serve')
  })

  it('a bare invocation is a usage error (exit 1)', async () => {
    expect(await runCli([], { INFINIA_TOKEN: 't' }, captureIo())).toBe(1)
  })

  it('a runtime error (unreadable plugin directory) exits 2', async () => {
    expect(await runCli(['validate', join(tmp, 'missing')], {}, captureIo())).toBe(2)
  })

  it('exitCodeFor maps the three CLI error classes (R13 included)', () => {
    expect(exitCodeFor(new CliUsageError('x'))).toBe(1)
    expect(exitCodeFor(new CliRuntimeError('x'))).toBe(2)
    expect(exitCodeFor(new CliSigint())).toBe(130)
    expect(exitCodeFor(new Error('x'))).toBe(1)
  })

  it('serve without INFINIA_TOKEN refuses to start (fail-closed, exit 1)', async () => {
    const io = captureIo()
    expect(await runCli(['serve'], {}, io)).toBe(1)
    expect(io.errors.join('\n')).toContain('INFINIA_TOKEN')
  })
})

describe('serve — dev registrations as a development skill source', () => {
  it('applyDevSkillRoots feeds dev.json plugin skill directories into the scan', async () => {
    const plugin = join(tmp, 'echo-plugin')
    mkdirSync(tmp, { recursive: true })
    await runInit(['init', plugin, '--yes', '--id', 'app.infinia.echo-plugin', '--name', 'Echo'], captureIo())
    await runDev(['dev', plugin, '--data-dir', tmp], captureIo())

    const skills = new SkillService({
      fs: createNodeFsPort(),
      logger: new FakeLogger(),
      dataDir: join(tmp, 'empty-data'),
      builtinRoot: null,
      workspaceRoot: null,
    })
    const roots = await applyDevSkillRoots({ dataDir: tmp, skills })
    expect(roots).toEqual([plugin])
    const page = await skills.list({})
    expect(page.items.map((item) => [item.id, item.source])).toEqual([['echo', 'builtin']])
  })

  it('applyDevSkillRoots is a no-op without a dev registry', async () => {
    const skills = new SkillService({
      fs: createNodeFsPort(),
      logger: new FakeLogger(),
      dataDir: tmp,
      builtinRoot: null,
      workspaceRoot: null,
    })
    expect(await applyDevSkillRoots({ dataDir: tmp, skills })).toEqual([])
    expect((await skills.list({})).items).toEqual([])
  })

  it('nodeIo reports interactive only for a TTY stdin', () => {
    // The test runner has no TTY stdin; the flag must be false there.
    expect(nodeIo().interactive).toBe(false)
    expect(captureIo().interactive).toBe(false)
  })
})
