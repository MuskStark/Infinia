/// <reference types="node" />

import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import type { UploadStore } from '@infinia/v2-agent'

import { AdapterError } from '../errors.js'

/**
 * Filesystem implementation of the agent's `UploadStore` port (S-15 R28,
 * card 核心补全 item 5): one file per attachment under
 * `<dataDir>/uploads/<id>`, created on demand. Ids are service-generated
 * (`at_…`), but any id that would escape the directory is refused.
 */

/** The directory holding the attachment files. */
export class FileUploadStore implements UploadStore {
  private readonly dir: string

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'uploads')
  }

  async put(id: string, bytes: Uint8Array): Promise<void> {
    const file = this.resolve(id)
    await mkdir(this.dir, { recursive: true })
    await writeFile(file, bytes)
  }

  async get(id: string): Promise<Uint8Array | null> {
    const file = this.resolve(id)
    try {
      const buffer = await readFile(file)
      return new Uint8Array(buffer)
    } catch (error) {
      if (errnoOf(error) === 'ENOENT') return null
      throw error
    }
  }

  async delete(id: string): Promise<boolean> {
    const file = this.resolve(id)
    try {
      await stat(file)
    } catch (error) {
      if (errnoOf(error) === 'ENOENT') return false
      throw error
    }
    await rm(file)
    return true
  }

  /** Guard the id against path traversal before it touches the layout. */
  private resolve(id: string): string {
    if (id === '' || id.includes('/') || id.includes('\\') || id.includes('..')) {
      throw new AdapterError('INVALID_UPLOAD_ID', `upload id is not a plain file name: '${id}'`)
    }
    return path.join(this.dir, id)
  }
}

function errnoOf(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) return undefined
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/** Convenience factory used by the composition root. */
export function createFileUploadStore(dataDir: string): FileUploadStore {
  return new FileUploadStore(dataDir)
}
