import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { AdapterError } from '../errors.js'
import { readLocalPackage } from './local-package.js'

/**
 * Local package reader tests (card R10.9, specs/store S-12 E13): a regular
 * file at most 20 MiB reads back as bytes; directories, missing paths and
 * over-limit files are `PACKAGE_UNREADABLE`. Every test uses a temp directory
 * removed afterwards.
 */

const cleanups: (() => void)[] = []

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'infinia-local-package-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

async function refusalOf(promise: Promise<Uint8Array>): Promise<AdapterError> {
  const caught = await promise.then(
    () => null,
    (error: unknown) => error,
  )
  if (!(caught instanceof AdapterError)) throw new Error(`expected AdapterError, got ${String(caught)}`)
  return caught
}

describe('readLocalPackage', () => {
  it('reads a regular file back as bytes', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'app.infinia.doc-tools-1.2.0.ipk')
    writeFileSync(file, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02]))
    const bytes = await readLocalPackage(file)
    expect(Array.from(bytes)).toEqual([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02])
  })

  it('E13 rejects a directory path', async () => {
    const dir = tempDir()
    const error = await refusalOf(readLocalPackage(dir))
    expect(error.code).toBe('PACKAGE_UNREADABLE')
  })

  it('E13 rejects a path that does not exist', async () => {
    const dir = tempDir()
    const error = await refusalOf(readLocalPackage(path.join(dir, 'nope.ipk')))
    expect(error.code).toBe('PACKAGE_UNREADABLE')
  })

  it('E13 rejects a file above the 20 MiB limit', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'too-big.ipk')
    writeFileSync(file, Buffer.alloc(20 * 1024 * 1024 + 1, 0x61))
    const error = await refusalOf(readLocalPackage(file))
    expect(error.code).toBe('PACKAGE_UNREADABLE')
    expect(error.message).toContain('20 MiB')
  })
})
