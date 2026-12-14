import type { Attachment, Clock, StorePort } from '@infinia/v2-protocol'

import { UploadError } from './errors.js'

/**
 * Upload service (S-15 R28, card 核心补全 item 5): attachments saved before
 * being referenced by a message. Bytes go to the injected `UploadStore` port
 * (the composition root supplies a filesystem implementation, e.g.
 * `<dataDir>/uploads/<id>` from `@infinia/v2-adapters`); the metadata record
 * persists in the `StorePort` key-value half under `upload/<id>`. No I/O here.
 */

/** R28: an empty body or a body over 20 MiB is INVALID_FILE. */
const MAX_BYTES = 20 * 1024 * 1024

/** KV prefix of the metadata records. */
const RECORD_PREFIX = 'upload/'

/**
 * The bytes store the service is given (plan: `put(id, bytes)` / `get(id)` /
 * `delete(id)`); the storage layout is entirely the implementation's choice.
 */
export interface UploadStore {
  /** Persist the bytes durably under `id`. */
  put(id: string, bytes: Uint8Array): Promise<void>
  /** The bytes for `id`, or `null` when absent. */
  get(id: string): Promise<Uint8Array | null>
  /** Remove the bytes for `id`; resolves `true` when something was removed. */
  delete(id: string): Promise<boolean>
}

/** Options of the upload service constructor. */
export interface UploadServiceOptions {
  /** The bytes store (see {@link UploadStore}). */
  uploads: UploadStore
  /** Key-value store for the metadata records. */
  store: StorePort
  /** Injectable time (reserved; records carry no timestamps in this build). */
  clock: Clock
  /** New attachment ids; defaults to a random `at_` id (S-15 E24). */
  generateId?: () => string
  /**
   * R28 conflict probe: whether a message still references the attachment
   * (the reference lives in session logs, which this service cannot read).
   * The composition root implements it over the log service; absent → no
   * upload is ever in conflict.
   */
  isReferenced?: ((uploadId: string) => Promise<boolean>) | undefined
}

/** Default `at_` id generator (same shape as the session id helper). */
function defaultUploadId(): string {
  const random = Math.random().toString(36).slice(2, 10)
  return `at_${Date.now().toString(36)}${random}`
}

export class UploadService {
  private readonly uploads: UploadStore
  private readonly store: StorePort
  private readonly clock: Clock
  private readonly generateId: () => string
  private readonly isReferenced: ((uploadId: string) => Promise<boolean>) | undefined

  constructor(options: UploadServiceOptions) {
    this.uploads = options.uploads
    this.store = options.store
    this.clock = options.clock
    this.generateId = options.generateId ?? defaultUploadId
    this.isReferenced = options.isReferenced
  }

  /**
   * `POST /uploads` (R28): validate the size, store the bytes, persist the
   * metadata record and answer the Attachment resource.
   */
  async save(input: { name: string; mediaType: string; bytes: Uint8Array }): Promise<Attachment> {
    if (input.bytes.byteLength === 0) {
      throw new UploadError('INVALID_FILE', 'the uploaded file is empty')
    }
    if (input.bytes.byteLength > MAX_BYTES) {
      throw new UploadError('INVALID_FILE', `the uploaded file exceeds the ${MAX_BYTES} byte limit`)
    }
    const id = this.generateId()
    await this.uploads.put(id, input.bytes)
    const record: Attachment = {
      id,
      name: input.name,
      sizeBytes: input.bytes.byteLength,
      mediaType: input.mediaType,
    }
    await this.store.set(`${RECORD_PREFIX}${id}`, record)
    return record
  }

  /** `GET /uploads/:id` (R28/E24/E25): the metadata, or UPLOAD_NOT_FOUND. */
  async get(uploadId: string): Promise<Attachment> {
    const record = await this.store.get(`${RECORD_PREFIX}${uploadId}`)
    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      throw new UploadError('UPLOAD_NOT_FOUND', `no upload '${uploadId}'`)
    }
    const candidate = record as Partial<Attachment>
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.name !== 'string' ||
      typeof candidate.sizeBytes !== 'number' ||
      typeof candidate.mediaType !== 'string'
    ) {
      throw new UploadError('UPLOAD_NOT_FOUND', `no upload '${uploadId}'`)
    }
    return { id: candidate.id, name: candidate.name, sizeBytes: candidate.sizeBytes, mediaType: candidate.mediaType }
  }

  /**
   * `DELETE /uploads/:id` (R28): an attachment a message still references is
   * a conflict; the bytes and the record go together on success.
   */
  async remove(uploadId: string): Promise<void> {
    await this.get(uploadId)
    if (this.isReferenced !== undefined && (await this.isReferenced(uploadId))) {
      throw new UploadError('UPLOAD_CONFLICT', `upload '${uploadId}' is referenced by a message`)
    }
    await this.uploads.delete(uploadId)
    await this.store.delete(`${RECORD_PREFIX}${uploadId}`)
  }
}
