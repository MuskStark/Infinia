import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { captureIo } from './test-io.js'

import { CliRuntimeError, CliUsageError } from './serve.js'
import { crc32, createStoreZip, readIpk, runPackage } from './package.js'

/**
 * `infinia package` and the store-only ZIP container (spec specs/cli/SPEC.md
 * R9, example E13): the package root holds `plugin.json` directly, entry
 * paths use `/` separators, and the smallest readable-and-validate `.ipk`
 * reader (shared with the future R2.10 installer) accepts the artifact.
 */

const FIXTURES = join(import.meta.dirname, '__fixtures__')

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-package-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('ZIP writer primitives', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
    expect(crc32(Buffer.alloc(0))).toBe(0)
  })

  it('writes a PK container with local headers, a central directory and an EOCD', () => {
    const zip = createStoreZip([
      { name: 'plugin.json', data: Buffer.from('{}\n') },
      { name: 'a/b.txt', data: Buffer.from('hello\n') },
    ])
    expect(zip.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004')
    expect(zip.includes(Buffer.from('PK\u0001\u0002'))).toBe(true)
    expect(zip.includes(Buffer.from('PK\u0005\u0006'))).toBe(true)
    // Store method: the raw bytes appear verbatim in the container.
    expect(zip.includes(Buffer.from('hello\n'))).toBe(true)
  })

  it('is byte-stable for identical input (fixed DOS timestamp)', () => {
    const entries = [{ name: 'x.txt', data: Buffer.from('same') }]
    expect(createStoreZip(entries)).toEqual(createStoreZip(entries))
  })
})

describe('readIpk — the minimal installer-grade reader', () => {
  it('round-trips a container: manifest, entry names and file bytes', () => {
    const zip = createStoreZip([
      { name: 'plugin.json', data: Buffer.from(JSON.stringify({ kind: 'infinia-plugin', specVersion: 1, id: 'app.infinia.x', name: 'X', description: 'd', version: '1.2.3' })) },
      { name: 'mcp/echo-server.mjs', data: Buffer.from('console.log(1)\n') },
    ])
    const path = join(tmp, 'app.infinia.x-1.2.3.ipk')
    writeFileSync(path, zip)
    const ipk = readIpk(path)
    expect(ipk.manifest).toMatchObject({ id: 'app.infinia.x', version: '1.2.3' })
    expect(ipk.entryNames.sort()).toEqual(['mcp/echo-server.mjs', 'plugin.json'])
    expect(ipk.files.get('mcp/echo-server.mjs')?.toString()).toBe('console.log(1)\n')
  })

  it('rejects a file that is not a ZIP container', () => {
    const path = join(tmp, 'garbage.ipk')
    writeFileSync(path, 'not a zip at all')
    expect(() => readIpk(path)).toThrow(CliRuntimeError)
  })

  it('rejects a container without a package-root plugin.json', () => {
    const zip = createStoreZip([{ name: 'nested/plugin.json', data: Buffer.from('{}') }])
    const path = join(tmp, 'nested.ipk')
    writeFileSync(path, zip)
    expect(() => readIpk(path)).toThrow(/plugin\.json/)
  })

  it('rejects a manifest whose entry files are missing from the container', () => {
    const manifest = JSON.stringify({
      kind: 'infinia-plugin', specVersion: 1, id: 'app.infinia.x', name: 'X', description: 'd', version: '1.0.0',
      mcpServers: [{ name: 'echo', transport: 'stdio', command: 'mcp/missing.mjs' }],
    })
    const zip = createStoreZip([{ name: 'plugin.json', data: Buffer.from(manifest) }])
    const path = join(tmp, 'noentry.ipk')
    writeFileSync(path, zip)
    expect(() => readIpk(path)).toThrow(/mcp\/missing\.mjs/)
  })
})

describe('package — E13', () => {
  it('writes <id>-<version>.ipk with the package root holding plugin.json', async () => {
    const dir = join(tmp, 'plugin')
    cpSync(join(FIXTURES, 'v1-valid'), dir, { recursive: true })
    const io = captureIo()
    expect(await runPackage(['package', dir], io)).toBe(0)
    const artifact = join(dir, 'app.infinia.fixture-1.0.0.ipk')
    expect(existsSync(artifact)).toBe(true)
    expect(readFileSync(artifact).subarray(0, 2).toString('latin1')).toBe('PK')
    expect(io.lines).toEqual([artifact])
    const ipk = readIpk(artifact)
    expect(ipk.manifest).toMatchObject({ id: 'app.infinia.fixture', version: '1.0.0' })
    expect(ipk.entryNames).toContain('plugin.json')
    expect(ipk.entryNames.some((name) => name.includes('\\'))).toBe(false)
  })

  it('honors --out for the artifact path', async () => {
    const dir = join(tmp, 'plugin')
    cpSync(join(FIXTURES, 'v1-valid'), dir, { recursive: true })
    const out = join(tmp, 'elsewhere.ipk')
    const io = captureIo()
    expect(await runPackage(['package', dir, '--out', out], io)).toBe(0)
    expect(existsSync(out)).toBe(true)
    expect(io.lines).toEqual([out])
  })

  it('refuses an --out that would overwrite a plugin source file (〔2026-12-13 补 · 代码审查〕)', async () => {
    const dir = join(tmp, 'plugin')
    cpSync(join(FIXTURES, 'v1-valid'), dir, { recursive: true })
    const manifest = readFileSync(join(dir, 'plugin.json'), 'utf8')
    for (const out of [join(dir, 'plugin.json'), join(dir, 'README.md')]) {
      await expect(runPackage(['package', dir, '--out', out], captureIo())).rejects.toThrow(CliUsageError)
    }
    expect(readFileSync(join(dir, 'plugin.json'), 'utf8')).toBe(manifest)
  })

  it('refuses an --out inside the build directory or naming an existing directory', async () => {
    const dir = join(tmp, 'plugin')
    cpSync(join(FIXTURES, 'v1-valid'), dir, { recursive: true })
    mkdirSync(join(tmp, 'a-directory'))
    for (const out of [join(dir, 'dist', 'x.ipk'), join(tmp, 'a-directory')]) {
      await expect(runPackage(['package', dir, '--out', out], captureIo())).rejects.toThrow(CliUsageError)
    }
    expect(existsSync(join(dir, 'dist', 'x.ipk'))).toBe(false)
  })

  it('overwrites an existing .ipk artifact, its own former output included', async () => {
    const dir = join(tmp, 'plugin')
    cpSync(join(FIXTURES, 'v1-valid'), dir, { recursive: true })
    expect(await runPackage(['package', dir], captureIo())).toBe(0)
    const artifact = join(dir, 'app.infinia.fixture-1.0.0.ipk')
    const first = readFileSync(artifact)
    expect(await runPackage(['package', dir], captureIo())).toBe(0)
    expect(readFileSync(artifact).equals(first)).toBe(true)
    const other = join(tmp, 'previous.ipk')
    writeFileSync(other, 'stale bytes')
    expect(await runPackage(['package', dir, '--out', other], captureIo())).toBe(0)
    expect(readFileSync(other).subarray(0, 2).toString('latin1')).toBe('PK')
  })

  it('a failing validation propagates exit code 1 and writes no artifact', async () => {
    const dir = join(tmp, 'broken')
    cpSync(join(FIXTURES, 'v6-version-invalid'), dir, { recursive: true })
    const io = captureIo()
    expect(await runPackage(['package', dir], io)).toBe(1)
    expect(existsSync(join(dir, 'app.infinia.fixture-1.0.ipk'))).toBe(false)
  })
})
