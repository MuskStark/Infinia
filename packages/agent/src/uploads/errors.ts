/**
 * Error codes raised by the upload service (S-15 R28, card 核心补全 item 5):
 * empty or oversized bodies (`INVALID_FILE`, 400), unknown ids
 * (`UPLOAD_NOT_FOUND`, 404) and deleting an attachment a message still
 * references (`UPLOAD_CONFLICT`, 409). HTTP status mapping stays in the
 * server layer (§3.2 / `errors.ts`).
 */
export type UploadErrorCode = 'INVALID_FILE' | 'UPLOAD_NOT_FOUND' | 'UPLOAD_CONFLICT'

/** Error with a stable machine-readable code for the upload domain. */
export class UploadError extends Error {
  readonly code: UploadErrorCode

  constructor(code: UploadErrorCode, message: string) {
    super(message)
    this.name = 'UploadError'
    this.code = code
  }
}
