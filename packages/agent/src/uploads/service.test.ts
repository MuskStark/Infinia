import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import { UploadError } from './errors.js'
import { UploadService } from './service.js'
import type { UploadStore } from './service.js'

/**
 * Upload service tests (S-15 R28/E24/E25, card 核心补全 item 5): the size
 * gate, save/get round trip, unknown ids, the reference conflict and byte +
 * record removal. Bytes live in an in-memory `UploadStore` double.
 */

/** In-memory `UploadStore` double (the adapter has its own file-based tests). */
class MemoryUploadStore implements UploadStore {
  readonly bytes = new Map<string, Uint8Array>()

  async put(id: string, data: Uint8Array): Promise<void> {
    this.bytes.set(id, data)
  }

  async get(id: string): Promise<Uint8Array | null> {
    return this.bytes.get(id) ?? null
  }

  async delete(id: string): Promise<boolean> {
    return this.bytes.delete(id)
  }
}

function makeService(options?: { referenced?: (uploadId: string) => Promise<boolean> }): {
  service: UploadService
  uploads: MemoryUploadStore
  store: FakeStorePort
} {
  const uploads = new MemoryUploadStore()
  const store = new FakeStorePort()
  const service = new UploadService({
    uploads,
    store,
    clock: new FakeClock(),
    ...(options?.referenced !== undefined ? { isReferenced: options.referenced } : {}),
  })
  return { service, uploads, store }
}

const encoder = new TextEncoder()

async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (error) {
    if (error instanceof UploadError) return error.code
    throw error
  }
  return '<resolved>'
}

describe('save (R28)', () => {
  it('stores bytes plus the metadata record and answers the Attachment', async () => {
    const { service, uploads, store } = makeService()

    const saved = await service.save({
      name: 'spec.md',
      mediaType: 'text/markdown',
      bytes: encoder.encode('# spec'),
    })

    expect(saved.id).toMatch(/^at_/)
    expect(saved).toEqual({ id: saved.id, name: 'spec.md', sizeBytes: 6, mediaType: 'text/markdown' })
    const stored = await uploads.get(saved.id)
    expect(new TextDecoder().decode(stored ?? new Uint8Array())).toBe('# spec')
    await expect(store.get(`upload/${saved.id}`)).resolves.toEqual(saved)
  })

  it('refuses an empty body and a body over 20 MiB with INVALID_FILE', async () => {
    const { service } = makeService()

    await expect(codeOf(service.save({ name: 'a', mediaType: 'text/plain', bytes: new Uint8Array() }))).resolves.toBe(
      'INVALID_FILE',
    )
    await expect(
      codeOf(service.save({ name: 'b', mediaType: 'application/octet-stream', bytes: new Uint8Array(20 * 1024 * 1024 + 1) })),
    ).resolves.toBe('INVALID_FILE')
    // 20 MiB exactly passes the gate.
    await expect(
      service.save({ name: 'c', mediaType: 'application/octet-stream', bytes: new Uint8Array(20 * 1024 * 1024) }),
    ).resolves.toMatchObject({ sizeBytes: 20 * 1024 * 1024 })
  })
})

describe('get (R28/E24/E25)', () => {
  it('answers the metadata of a saved upload (E24)', async () => {
    const { service } = makeService()
    const saved = await service.save({ name: 'logo.png', mediaType: 'image/png', bytes: encoder.encode('png') })
    await expect(service.get(saved.id)).resolves.toEqual(saved)
  })

  it('answers UPLOAD_NOT_FOUND for an unknown id (E25)', async () => {
    const { service } = makeService()
    await expect(codeOf(service.get('at_missing'))).resolves.toBe('UPLOAD_NOT_FOUND')
  })
})

describe('remove (R28)', () => {
  it('drops the bytes and the record together', async () => {
    const { service, uploads, store } = makeService()
    const saved = await service.save({ name: 'a.txt', mediaType: 'text/plain', bytes: encoder.encode('a') })

    await service.remove(saved.id)

    await expect(codeOf(service.get(saved.id))).resolves.toBe('UPLOAD_NOT_FOUND')
    await expect(uploads.get(saved.id)).resolves.toBeNull()
    await expect(store.get(`upload/${saved.id}`)).resolves.toBeNull()
  })

  it('conflicts instead of deleting when the reference probe fires (R28)', async () => {
    const { service, uploads, store } = makeService({
      referenced: async () => true,
    })
    const saved = await service.save({ name: 'a.txt', mediaType: 'text/plain', bytes: encoder.encode('a') })

    await expect(codeOf(service.remove(saved.id))).resolves.toBe('UPLOAD_CONFLICT')
    // Nothing was removed.
    await expect(service.get(saved.id)).resolves.toEqual(saved)
    await expect(uploads.get(saved.id)).resolves.toBeTruthy()
    await expect(store.get(`upload/${saved.id}`)).resolves.toBeTruthy()
  })

  it('answers UPLOAD_NOT_FOUND when the record is missing, before any probe', async () => {
    const { service } = makeService({ referenced: async () => true })
    await expect(codeOf(service.remove('at_missing'))).resolves.toBe('UPLOAD_NOT_FOUND')
  })
})
