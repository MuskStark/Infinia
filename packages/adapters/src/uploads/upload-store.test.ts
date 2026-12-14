/// <reference types="node" />

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { FileUploadStore } from './upload-store.js'

/**
 * File upload store tests (card 核心补全 item 5): put/get/delete over a real
 * temp directory, the `uploads/` layout, missing ids answering `null`, and
 * the traversal guard.
 */

const cleanups: (() => void)[] = []

function tempDataDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'infinia-uploads-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

describe('FileUploadStore', () => {
  it('stores bytes under <dataDir>/uploads/<id> and reads them back', async () => {
    const dataDir = tempDataDir()
    const store = new FileUploadStore(dataDir)
    const bytes = new TextEncoder().encode('attachment-bytes')

    await store.put('at_1', bytes)

    // The layout: exactly one uploads directory holding one file.
    expect(readdirSync(dataDir)).toEqual(['uploads'])
    expect(readdirSync(path.join(dataDir, 'uploads'))).toEqual(['at_1'])
    expect(readFileSync(path.join(dataDir, 'uploads', 'at_1'))).toEqual(Buffer.from(bytes))

    const read = await store.get('at_1')
    expect(read).toEqual(bytes)
    expect(await store.delete('at_1')).toBe(true)
    await expect(store.get('at_1')).resolves.toBeNull()
    await expect(store.delete('at_1')).resolves.toBe(false)
  })

  it('answers null for missing ids instead of throwing', async () => {
    const store = new FileUploadStore(tempDataDir())
    await expect(store.get('at_absent')).resolves.toBeNull()
    await expect(store.delete('at_absent')).resolves.toBe(false)
  })

  it('creates the uploads directory lazily on first put', async () => {
    const dataDir = tempDataDir()
    const store = new FileUploadStore(dataDir)
    await expect(store.get('at_first')).resolves.toBeNull()

    await store.put('at_first', new Uint8Array([1]))
    expect(statSync(path.join(dataDir, 'uploads')).isDirectory()).toBe(true)
  })

  it('refuses ids that would escape the directory', async () => {
    const store = new FileUploadStore(tempDataDir())
    const bytes = new Uint8Array([1])

    await expect(store.put('../escape', bytes)).rejects.toMatchObject({ code: 'INVALID_UPLOAD_ID' })
    await expect(store.get('a/b')).rejects.toMatchObject({ code: 'INVALID_UPLOAD_ID' })
    await expect(store.delete('..\\escape')).rejects.toMatchObject({ code: 'INVALID_UPLOAD_ID' })
  })
})
