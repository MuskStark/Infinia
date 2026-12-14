import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse, resolve } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { captureIo } from './test-io.js'

import { runBuild } from './build.js'

/**
 * `infinia build` (spec specs/cli/SPEC.md R8, examples E11/E12): validation
 * reuses the exact validate implementation, the dist layout mirrors the
 * manifest's declared resources only (the README is not copied), a stale dist
 * is cleared first, and a failing validation leaves no dist behind.
 */

const FIXTURES = join(import.meta.dirname, '__fixtures__')

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-build-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

function copyFixture(name: string): string {
  const dir = join(tmp, name)
  cpSync(join(FIXTURES, name), dir, { recursive: true })
  return dir
}

describe('build — normalized dist (E11)', () => {
  it('copies exactly the manifest-declared resources and lists them', async () => {
    const dir = copyFixture('v1-valid')
    const io = captureIo()
    expect(await runBuild(['build', dir], io)).toBe(0)
    const dist = join(dir, 'dist')
    expect(existsSync(join(dist, 'plugin.json'))).toBe(true)
    expect(existsSync(join(dist, 'mcp', 'echo-server.mjs'))).toBe(true)
    expect(existsSync(join(dist, 'skills', 'demo', 'SKILL.md'))).toBe(true)
    // README.md is not declared in the manifest → not copied (E11).
    expect(existsSync(join(dist, 'README.md'))).toBe(false)
    expect(io.lines.sort()).toEqual([
      join(dist, 'mcp', 'echo-server.mjs'),
      join(dist, 'plugin.json'),
      join(dist, 'skills', 'demo', 'SKILL.md'),
    ])
  })

  it('copies the manifest verbatim, byte for byte', async () => {
    const dir = copyFixture('v1-valid')
    await runBuild(['build', dir], captureIo())
    expect(readFileSync(join(dir, 'dist', 'plugin.json'))).toEqual(readFileSync(join(dir, 'plugin.json')))
  })

  it('honors --out and creates the target', async () => {
    const dir = copyFixture('v1-valid')
    const out = join(tmp, 'somewhere', 'normalized')
    expect(await runBuild(['build', dir, '--out', out], captureIo())).toBe(0)
    expect(existsSync(join(out, 'plugin.json'))).toBe(true)
    expect(existsSync(join(dir, 'dist'))).toBe(false)
  })

  it('clears a stale dist before writing', async () => {
    const dir = copyFixture('v1-valid')
    mkdirSync(join(dir, 'dist'), { recursive: true })
    writeFileSync(join(dir, 'dist', 'stale.txt'), 'old')
    await runBuild(['build', dir], captureIo())
    expect(existsSync(join(dir, 'dist', 'stale.txt'))).toBe(false)
  })

  it.each([
    ['the plugin directory itself', (dir: string) => dir],
    ['a directory that contains the plugin', (dir: string) => join(dir, '..')],
    ['the home directory', () => homedir()],
    ['a filesystem root', (dir: string) => parse(dir).root],
  ])('refuses an --out that is %s and deletes nothing', async (_label, outOf) => {
    // The out directory is cleared before the build writes it; pointed at
    // the wrong place that `rmSync` took the plugin — or a home directory.
    const dir = copyFixture('v1-valid')
    const out = resolve(outOf(dir))
    const sibling = join(tmp, 'keep-me.txt')
    writeFileSync(sibling, 'still here')
    await expect(runBuild(['build', dir, '--out', out], captureIo())).rejects.toThrow(/--out/)
    expect(existsSync(join(dir, 'plugin.json'))).toBe(true)
    expect(existsSync(sibling)).toBe(true)
  })

  it('a missing <dir> argument is a usage error', async () => {
    await expect(runBuild(['build', '--out', '/tmp/x'], captureIo())).rejects.toThrow(/directory/)
  })
})

describe('build — failing validation (E12)', () => {
  it('prints the diagnostics, exits 1 and creates no dist', async () => {
    const dir = copyFixture('v6-version-invalid')
    const io = captureIo()
    expect(await runBuild(['build', dir], io)).toBe(1)
    expect(existsSync(join(dir, 'dist'))).toBe(false)
    const parsed = JSON.parse(io.lines[0] ?? '') as { code: string }
    expect(parsed).toMatchObject({ code: 'VERSION_INVALID' })
  })
})
