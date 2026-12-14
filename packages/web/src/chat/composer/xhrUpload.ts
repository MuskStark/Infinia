/*
 * Upload adapter for attachment chips (card F2.11). The client Api's
 * `uploadAttachment` (F0.3) cannot report progress — its `fetch` seam has no
 * upload callback — so the composer wraps `XMLHttpRequest` instead, the only
 * browser transport with `upload.onprogress`. The adapter is injectable: the
 * shell passes an `AttachmentUploader` down, tests substitute a fake, and the
 * default is built from the injected `baseUrl`/`token` triple. No global
 * `fetch` is touched.
 *
 * Contract mirrors `POST /api/v1/uploads` (S-15 R28 as amended 2026-12-03):
 * the body is the file's raw bytes with `Content-Type: application/octet-stream`,
 * the file name and media type travel as the `name`/`mediaType` query
 * parameters, 201 with the Attachment resource, failures as the error envelope.
 */
import { AttachmentSchema, type Attachment } from '@infinia/v2-protocol'
import { ApiError } from '@infinia/v2-client'

// The client's two client-invented failure codes (client errors.ts). They are
// not re-exported from the package index, so the literals are mirrored here.
const INVALID_RESPONSE = 'INVALID_RESPONSE'
const NETWORK_FAILED = 'NETWORK_FAILED'

/** Progress callback argument: 0–100, rounded. */
export type UploadProgressPercent = number

export interface UploadOptions {
  /** Called as `upload.onprogress` fires; the last call before success is 100. */
  onUploadProgress?: ((percent: UploadProgressPercent) => void) | undefined
  /** Aborting the signal aborts the XHR and rejects with an AbortError. */
  signal?: AbortSignal | undefined
}

/** The seam the composer chips drive; implemented here over XHR. */
export interface AttachmentUploader {
  upload(file: File, options?: UploadOptions): Promise<Attachment>
}

/**
 * The XHR surface this adapter actually touches, structural so the default
 * `new XMLHttpRequest()` fits and tests can script a fake.
 */
export interface UploadXhr {
  status: number
  responseText: string
  readonly upload: { onprogress: ((event: ProgressEvent) => void) | null }
  onloadend: (() => void) | null
  onerror: (() => void) | null
  onabort: (() => void) | null
  open(method: string, url: string): void
  setRequestHeader(name: string, value: string): void
  send(body: File): void
  abort(): void
}

export interface XhrUploaderOptions {
  /** Server origin, e.g. `http://127.0.0.1:8787`; a base path is preserved. */
  baseUrl: string
  /** Bearer token; the empty string sends no Authorization header. */
  token: string
  /** XHR constructor override (tests inject a scripted fake). */
  xhrFactory?: (() => UploadXhr) | undefined
}

/** Percent for one progress event; `lengthComputable === false` reports 0. */
function percentOf(event: ProgressEvent): UploadProgressPercent {
  if (!event.lengthComputable || event.total <= 0) return 0
  return Math.min(100, Math.round((event.loaded / event.total) * 100))
}

/**
 * `${baseUrl}/api/v1/uploads?name=&mediaType=` with a preserved base path.
 * Files without a browser media type announce `application/octet-stream`,
 * matching the body Content-Type the contract fixes.
 */
function uploadUrl(baseUrl: string, file: File): string {
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}/api/v1/uploads`)
  url.searchParams.set('name', file.name)
  url.searchParams.set('mediaType', file.type === '' ? 'application/octet-stream' : file.type)
  return url.toString()
}

/**
 * The default adapter: one XHR per upload against `${baseUrl}/api/v1/uploads`.
 * Errors become `ApiError` exactly like the fetch client — the error envelope
 * when the server answered, `NETWORK_FAILED` when it never did.
 */
export function createXhrUploader(options: XhrUploaderOptions): AttachmentUploader {
  const newXhr = options.xhrFactory ?? (() => new XMLHttpRequest() as UploadXhr)
  return {
    upload(file, uploadOptions = {}) {
      return new Promise<Attachment>((resolve, reject) => {
        const xhr = newXhr()
        let settled = false
        const fail = (error: unknown): void => {
          if (settled) return
          settled = true
          reject(error)
        }
        const succeed = (attachment: Attachment): void => {
          if (settled) return
          settled = true
          resolve(attachment)
        }

        if (uploadOptions.signal !== undefined) {
          const signal = uploadOptions.signal
          if (signal.aborted) {
            fail(new DOMException('The upload was aborted.', 'AbortError'))
            return
          }
          signal.addEventListener('abort', () => xhr.abort(), { once: true })
        }

        xhr.open('POST', uploadUrl(options.baseUrl, file))
        xhr.setRequestHeader('Content-Type', 'application/octet-stream')
        if (options.token !== '') xhr.setRequestHeader('Authorization', `Bearer ${options.token}`)

        xhr.upload.onprogress = (event) => {
          uploadOptions.onUploadProgress?.(percentOf(event))
        }
        xhr.onloadend = (): void => {
          if (settled) return
          const raw = xhr.responseText
          let parsed: unknown
          try {
            parsed = JSON.parse(raw) as unknown
          } catch {
            parsed = undefined
          }
          if (xhr.status !== 201) {
            const envelope =
              parsed !== undefined && typeof parsed === 'object' && parsed !== null && 'error' in parsed
                ? (parsed as { error: { code: string; message: string; details?: unknown } })
                : undefined
            fail(
              envelope !== undefined
                ? new ApiError({
                    status: xhr.status,
                    code: envelope.error.code,
                    message: envelope.error.message,
                    details: envelope.error.details,
                  })
                : new ApiError({
                    status: xhr.status,
                    code: INVALID_RESPONSE,
                    message: `error body was not a valid error envelope (HTTP ${xhr.status})`,
                    details: raw,
                  }),
            )
            return
          }
          const result = AttachmentSchema.safeParse(parsed)
          if (!result.success) {
            fail(
              new ApiError({
                status: xhr.status,
                code: INVALID_RESPONSE,
                message: 'response body failed the protocol schema',
                details: result.error.issues,
              }),
            )
            return
          }
          uploadOptions.onUploadProgress?.(100)
          succeed(result.data)
        }
        xhr.onerror = (): void => {
          fail(
            new ApiError({
              status: 0,
              code: NETWORK_FAILED,
              message: 'the request failed before a response arrived',
            }),
          )
        }
        xhr.onabort = (): void => {
          fail(new DOMException('The upload was aborted.', 'AbortError'))
        }

        xhr.send(file)
      })
    },
  }
}
