import { readFile, stat } from 'node:fs/promises'

import { AdapterError } from '../errors.js'

/**
 * Local `.ipk` reader for the store's local-package route (card R10.9,
 * specs/store S-12 R13): only an existing regular file of at most 20 MiB is
 * accepted, everything else is a `PACKAGE_UNREADABLE` refusal.
 */

const MAX_PACKAGE_BYTES = 20 * 1024 * 1024

export async function readLocalPackage(path: string): Promise<Uint8Array> {
  let stats
  try {
    stats = await stat(path)
  } catch {
    throw new AdapterError('PACKAGE_UNREADABLE', `cannot read package file: ${path}`)
  }
  if (!stats.isFile()) throw new AdapterError('PACKAGE_UNREADABLE', `package path is not a regular file: ${path}`)
  if (stats.size > MAX_PACKAGE_BYTES) {
    throw new AdapterError('PACKAGE_UNREADABLE', `package file exceeds the 20 MiB limit: ${path}`)
  }
  return new Uint8Array(await readFile(path))
}
