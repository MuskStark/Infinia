/// <reference types="node" />

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { AdapterError } from '../errors.js'
import { createFileBlobStore } from './blob-store.js'

/**
 * Package file blob store (specs/store R18 layout, card R10.8): keys are
 * strictly `<packageId>/<version>.ipk` (no traversal), writes go through a
 * temp file + rename, `get` answers `null` for missing blobs and `delete`
 * reports whether it removed anything. Each test runs in a temp directory.
 */

const KEY = 'app.infinia.doc-tools/1.2.0.ipk'

let root = ''

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  root = ''
})

function store(): ReturnType<typeof createFileBlobStore> {
  root = mkdtempSync(path.join(tmpdir(), 'infinia-cloud-blobs-'))
  return createFileBlobStore(root)
}

describe('createFileBlobStore', () => {
  it('writes <packageId>/<version>.ipk under the store dir and reads it back byte-exactly', async () => {
    const blobStore = store()
    const bytes = new Uint8Array(randomBytes(1000))
    await blobStore.put(KEY, bytes)
    expect(existsSync(path.join(root, 'app.infinia.doc-tools', '1.2.0.ipk'))).toBe(true)
    expect(readdirSync(path.join(root, 'app.infinia.doc-tools'))).toEqual(['1.2.0.ipk'])
    const loaded = await blobStore.get(KEY)
    expect(Array.from(loaded ?? [])).toEqual(Array.from(bytes))
  })

  it('answers null when the blob does not exist', async () => {
    const blobStore = store()
    await expect(blobStore.get('app.infinia.doc-tools/9.9.9.ipk')).resolves.toBeNull()
  })

  it('delete reports whether it removed anything', async () => {
    const blobStore = store()
    await blobStore.put(KEY, new Uint8Array([1, 2, 3]))
    await expect(blobStore.delete(KEY)).resolves.toBe(true)
    await expect(blobStore.get(KEY)).resolves.toBeNull()
    await expect(blobStore.delete(KEY)).resolves.toBe(false)
  })

  it('rejects keys outside the <packageId>/<version>.ipk shape on every operation', async () => {
    const blobStore = store()
    const badKeys = [
      'app.infinia.doc-tools/../../../etc/passwd', // traversal through the id segment
      'app.infinia.doc-tools', // missing version segment
      'other/1.2.0.ipk', // id outside the app.infinia namespace
      'app.infinia.doc-tools/1.2.ipk', // version is not three numbers
      'app.infinia.doc-tools/latest.ipk', // version is not numeric
      '/app.infinia.doc-tools/1.2.0.ipk', // empty first segment
    ]
    for (const key of badKeys) {
      await expect(blobStore.put(key, new Uint8Array([1])), key).rejects.toMatchObject({ code: 'PACKAGE_UNREADABLE' })
      await expect(blobStore.get(key), key).rejects.toMatchObject({ code: 'PACKAGE_UNREADABLE' })
      await expect(blobStore.delete(key), key).rejects.toMatchObject({ code: 'PACKAGE_UNREADABLE' })
    }
  })
})
