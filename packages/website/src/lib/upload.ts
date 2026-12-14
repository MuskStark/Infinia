import { ApiError, REQUEST_MARKER } from './api.js'

/*
 * Package upload (S-25 R21): the one call that needs upload progress, which
 * `fetch` cannot report — so it goes through `XMLHttpRequest`, still
 * same-origin with the session cookie and the request marker of R26.
 */

export interface UploadOptions {
  /** Called with the percentage of bytes sent so far. */
  onProgress?: (percent: number) => void
}

export function uploadPackage(url: string, file: Blob, options: UploadOptions = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', url)
    request.withCredentials = true
    request.setRequestHeader('Content-Type', 'application/octet-stream')
    request.setRequestHeader(REQUEST_MARKER, '1')
    request.setRequestHeader('Accept', 'application/json')
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.(Math.round((event.loaded / event.total) * 100))
    }
    request.onerror = () => reject(new ApiError(0, 'NETWORK', 'upload failed'))
    request.onload = () => {
      const text = request.responseText
      let payload: unknown = null
      if (text !== '') {
        try {
          payload = JSON.parse(text)
        } catch {
          payload = text
        }
      }
      if (request.status >= 200 && request.status < 300) {
        resolve(payload)
        return
      }
      const envelope = typeof payload === 'object' && payload !== null ? (payload as { error?: { code?: unknown; message?: unknown } }).error : undefined
      const code = typeof envelope?.code === 'string' ? envelope.code : `HTTP_${request.status}`
      reject(new ApiError(request.status, code, typeof envelope?.message === 'string' ? envelope.message : 'upload failed'))
    }
    request.send(file)
  })
}
