/// <reference types="node" />

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import type { BlobStore } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * Package file blob store (specs/store R18, card R10.8): package bytes land
 * at `<dir>/<packageId>/<version>.ipk`, keys validated against the package
 * id and version grammars so nothing can traverse out of the store, writes
 * through a temp file + rename so downloads never serve partial bytes.
 */

/** Package id grammar (specs/store R20) and version grammar of a stored key. */
const PACKAGE_ID = /^app\.infinia\.[a-z0-9][a-z0-9-]{0,62}$/
const VERSION = /^\d+\.\d+\.\d+$/

let tempCounter = 0

/** Resolves a validated key to its absolute path inside `dir`. */
function blobPath(dir: string, key: string): string {
  const separator = key.indexOf('/')
  const packageId = separator < 0 ? '' : key.slice(0, separator)
  const fileName = key.slice(separator + 1)
  const version = fileName.endsWith('.ipk') ? fileName.slice(0, -'.ipk'.length) : ''
  if (!PACKAGE_ID.test(packageId) || !VERSION.test(version)) {
    throw new AdapterError('PACKAGE_UNREADABLE', `blob key must be <packageId>/<version>.ipk within the store, got '${key}'`)
  }
  return path.join(dir, packageId, fileName)
}

function failed(key: string, action: string, error: unknown): AdapterError {
  const detail = error instanceof Error ? error.message : String(error)
  return new AdapterError('PACKAGE_UNREADABLE', `${action} package blob '${key}' failed: ${detail}`)
}

/**
 * The `BlobStore` port over the data directory's package tree (R18). `get`
 * answers `null` for a missing blob (the download route makes that its 404),
 * `delete` answers whether it removed anything, and every operation refuses
 * off-grammar keys with `PACKAGE_UNREADABLE` before touching the filesystem.
 */
export function createFileBlobStore(dir: string): BlobStore {
  return {
    async put(key: string, bytes: Uint8Array): Promise<void> {
      const target = blobPath(dir, key)
      try {
        await mkdir(path.dirname(target), { recursive: true })
        const temp = `${target}.${Date.now()}.${(tempCounter += 1)}.tmp`
        await writeFile(temp, bytes)
        await rename(temp, target)
      } catch (error) {
        throw failed(key, 'writing', error)
      }
    },

    async get(key: string): Promise<Uint8Array | null> {
      const target = blobPath(dir, key)
      try {
        return new Uint8Array(await readFile(target))
      } catch {
        return null
      }
    },

    async delete(key: string): Promise<boolean> {
      const target = blobPath(dir, key)
      try {
        await unlink(target)
        return true
      } catch (error) {
        if (typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT') return false
        throw failed(key, 'deleting', error)
      }
    },
  }
}
