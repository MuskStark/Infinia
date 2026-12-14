import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { captureIo } from './test-io.js'

import { parseSkillManifest } from '@infinia/v2-agent'

import { CliRuntimeError, CliUsageError } from './serve.js'
import { answersFromFlags, normalizeEntryCommand, runInit, skeletonFiles, slugify, writeSkeleton } from './init.js'
import { runPackage } from './package.js'
import { runBuild } from './build.js'
import { runValidate } from './validate.js'
import { readIpk } from './package.js'

/**
 * `infinia init` (spec specs/cli/SPEC.md R4/R5, examples E1–E3, R11 chain):
 * the skeleton is exactly four files, the generated manifest matches E1, the
 * target-exists and missing---id cases are usage errors, and the scaffold
 * passes validate → build → package with exit code 0 end to end.
 */

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-init-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

function readManifest(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')) as Record<string, unknown>
}

describe('init — non-interactive skeleton (E1 shape)', () => {
  it('writes exactly the four skeleton files and lists them on stdout', async () => {
    const dir = join(tmp, 'echo-plugin')
    const io = captureIo()
    const code = await runInit(['init', dir, '--yes', '--id', 'app.infinia.echo-plugin', '--name', 'Echo'], io)
    expect(code).toBe(0)
    expect(readdirSync(dir).sort()).toEqual(['README.md', 'mcp', 'plugin.json', 'skills'])
    expect(io.lines).toEqual([
      join(dir, 'plugin.json'),
      join(dir, 'README.md'),
      join(dir, 'mcp', 'echo-server.mjs'),
      join(dir, 'skills', 'echo', 'SKILL.md'),
    ])
  })

  it('generates the E1 manifest verbatim', async () => {
    const dir = join(tmp, 'echo-plugin')
    await runInit(['init', dir, '--yes', '--id', 'app.infinia.echo-plugin', '--name', 'Echo'], captureIo())
    expect(readManifest(dir)).toMatchObject({
      kind: 'infinia-plugin',
      specVersion: 1,
      id: 'app.infinia.echo-plugin',
      name: 'Echo',
      description: 'Echo plugin',
      version: '0.1.0',
      mcpServers: [{ name: 'echo', transport: 'stdio', command: 'mcp/echo-server.mjs' }],
      skills: [{ path: 'skills/echo' }],
    })
  })

  it('defaults the display name to the target directory basename', async () => {
    const dir = join(tmp, 'my-plugin')
    await runInit(['init', dir, '--yes', '--id', 'app.infinia.my-plugin'], captureIo())
    expect(readManifest(dir)).toMatchObject({ name: 'my-plugin' })
  })

  it('writes a runnable echo MCP server speaking newline-delimited JSON-RPC', async () => {
    const dir = join(tmp, 'echo-plugin')
    await runInit(['init', dir, '--yes', '--id', 'app.infinia.echo-plugin'], captureIo())
    const source = readFileSync(join(dir, 'mcp', 'echo-server.mjs'), 'utf8')
    expect(source).toContain("'tools/list'")
    expect(source).toContain("'tools/call'")
    expect(source).toContain('node:readline')
    expect(source).not.toMatch(/from '(?!node:)/)
  })

  it('writes a SKILL.md that passes the S-08 R3 manifest parser', async () => {
    const dir = join(tmp, 'echo-plugin')
    await runInit(['init', dir, '--yes', '--id', 'app.infinia.echo-plugin', '--name', 'Echo'], captureIo())
    const parsed = parseSkillManifest(readFileSync(join(dir, 'skills', 'echo', 'SKILL.md'), 'utf8'))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.manifest.name).toBe('Echo')
      expect(parsed.manifest.description).toBe('Echo plugin')
    }
  })
})

describe('init — error paths (E2/E3)', () => {
  it('E2: an existing target directory (even empty) is a usage error with no writes', async () => {
    const dir = join(tmp, 'echo-plugin')
    mkdirSync(dir, { recursive: true })
    const io = captureIo()
    await expect(runInit(['init', dir, '--yes', '--id', 'app.infinia.echo-plugin'], io)).rejects.toThrow(
      `directory already exists: ${dir}`,
    )
    expect(existsSync(join(dir, 'plugin.json'))).toBe(false)
  })

  it('E3: --yes without --id demands the id explicitly', async () => {
    await expect(runInit(['init', join(tmp, 'p'), '--yes'], captureIo())).rejects.toThrow(
      '--id is required in non-interactive mode',
    )
  })

  it('a missing <dir> argument is a usage error', async () => {
    await expect(runInit(['init', '--yes', '--id', 'app.infinia.p'], captureIo())).rejects.toThrow(/directory/)
  })

  it('http/sse cannot be scaffolded non-interactively (no URL flag exists)', async () => {
    await expect(
      runInit(['init', join(tmp, 'p'), '--yes', '--id', 'app.infinia.p', '--transport', 'http'], captureIo()),
    ).rejects.toThrow(/--transport http/)
  })

  it('rejects an id outside the app.infinia grammar', async () => {
    await expect(runInit(['init', join(tmp, 'p'), '--yes', '--id', 'acme.echo'], captureIo())).rejects.toThrow(/--id/)
  })
})

describe('init — R11 self-contained chain init → validate → build → package', () => {
  it('the scaffold passes the whole chain with exit code 0', async () => {
    const dir = join(tmp, 'echo-plugin')
    expect(await runInit(['init', dir, '--yes', '--id', 'app.infinia.echo-plugin', '--name', 'Echo'], captureIo())).toBe(0)
    const ioValidate = captureIo()
    expect(await runValidate(['validate', dir], ioValidate)).toBe(0)
    expect(ioValidate.lines).toEqual(['ok'])
    expect(await runBuild(['build', dir], captureIo())).toBe(0)
    const ioPackage = captureIo()
    expect(await runPackage(['package', dir], ioPackage)).toBe(0)
    const artifact = join(dir, 'app.infinia.echo-plugin-0.1.0.ipk')
    expect(existsSync(artifact)).toBe(true)
    const ipk = readIpk(artifact)
    expect(ipk.manifest).toMatchObject({ id: 'app.infinia.echo-plugin', version: '0.1.0' })
    expect(ipk.entryNames).toContain('plugin.json')
    expect(ipk.entryNames).toContain('mcp/echo-server.mjs')
  })
})

describe('init — helpers', () => {
  it('slugifies display names into package-safe slugs', () => {
    expect(slugify('Echo')).toBe('echo')
    expect(slugify('My Cool Plugin!')).toBe('my-cool-plugin')
    expect(slugify('  spaced  out  ')).toBe('spaced-out')
    expect(slugify('')).toBe('')
  })

  it('normalizes the entry answer: a leading node command becomes the file path', () => {
    expect(normalizeEntryCommand('node mcp/echo-server.mjs')).toBe('mcp/echo-server.mjs')
    expect(normalizeEntryCommand('mcp/echo-server.mjs')).toBe('mcp/echo-server.mjs')
    expect(normalizeEntryCommand('  node server.js  ')).toBe('server.js')
  })
})

describe('init — exclusive scaffold writes (〔2026-12-13 补 · 代码审查〕)', () => {
  const flags = ['--yes', '--id', 'app.infinia.echo-plugin', '--name', 'Echo']
  const files = (): Array<{ path: string; content: string }> =>
    skeletonFiles(answersFromFlags('app.infinia.echo-plugin', 'Echo', 'stdio', undefined))

  it('a dangling symlink target is refused and nothing is written through the link', async () => {
    const link = join(tmp, 'link-plugin')
    symlinkSync(join(tmp, 'elsewhere'), link)
    await expect(runInit(['init', link, ...flags], captureIo())).rejects.toThrow(CliUsageError)
    expect(existsSync(join(tmp, 'elsewhere'))).toBe(false)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
  })

  it('does not write into a target that appeared after the first check', () => {
    const dir = join(tmp, 'raced-plugin')
    mkdirSync(dir)
    writeFileSync(join(dir, 'plugin.json'), 'USER DATA')
    expect(() => writeSkeleton(dir, files(), captureIo())).toThrow(CliUsageError)
    expect(readFileSync(join(dir, 'plugin.json'), 'utf8')).toBe('USER DATA')
    expect(readdirSync(dir)).toEqual(['plugin.json'])
  })

  it('rolls back the root it created when a file cannot be written', () => {
    const dir = join(tmp, 'partial-plugin')
    // A repeated path makes the second exclusive write fail midway.
    const duplicate = [...files(), { path: 'plugin.json', content: '{}' }]
    expect(() => writeSkeleton(dir, duplicate, captureIo())).toThrow(CliRuntimeError)
    expect(existsSync(dir)).toBe(false)
  })

  it('writes into nested, not-yet-existing parents and lists the files', () => {
    const dir = join(tmp, 'a', 'b', 'nested-plugin')
    const io = captureIo()
    const written = writeSkeleton(dir, files(), io)
    expect(written).toHaveLength(4)
    expect(io.lines).toEqual(written)
    expect(readManifest(dir).id).toBe('app.infinia.echo-plugin')
  })
})
