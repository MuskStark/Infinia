import { AttachmentSchema, ErrorEnvelopeSchema, type Attachment } from '@infinia/v2-protocol'

import { ApiError, INVALID_RESPONSE, NETWORK_FAILED } from './errors.js'
import {
  buildQuery,
  fetchResource,
  fetchVoid,
  type ApiContext,
  type RequestOptions,
} from './http.js'

/**
 * Upload routes (S-15 路由表「文件」域, 3 routes). Per the 2026-12-03 route
 * amendment the POST body is the file's raw bytes with
 * `Content-Type: application/octet-stream`; the file name and media type travel
 * as the `name` and `mediaType` query parameters (R28 — multipart is left to a
 * later card). The request is issued through the injected `ApiContext` directly
 * because the shared plumbing in `http.ts` only knows JSON and FormData bodies.
 * Files without a browser media type announce `application/octet-stream`, the
 * same default the server side of the contract implies.
 */
const FALLBACK_MEDIA_TYPE = 'application/octet-stream'

/** `joinUrl` twin from `http.ts`: keep a non-root base path intact. */
function uploadUrl(ctx: ApiContext, file: File): URL {
  const query = buildQuery({
    name: file.name,
    mediaType: file.type === '' ? FALLBACK_MEDIA_TYPE : file.type,
  })
  return new URL(`${ctx.baseUrl.replace(/\/+$/, '')}/api/v1/uploads${query}`)
}

/** Map a failure body to ApiError exactly like `http.ts`'s `errorOf`. */
function uploadErrorOf(response: Response, raw: string): ApiError {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    parsed = undefined
  }
  if (parsed !== undefined) {
    const envelope = ErrorEnvelopeSchema.safeParse(parsed)
    if (envelope.success) {
      return new ApiError({
        status: response.status,
        code: envelope.data.error.code,
        message: envelope.data.error.message,
        details: envelope.data.error.details,
      })
    }
  }
  return new ApiError({
    status: response.status,
    code: INVALID_RESPONSE,
    message: `error body was not a valid error envelope (HTTP ${response.status})`,
    details: raw,
  })
}

export function createUploadsApi(ctx: ApiContext) {
  return {
    /** POST /uploads — raw bytes, 201 with the Attachment record (R28). */
    async uploadAttachment(file: File, options: RequestOptions = {}): Promise<Attachment> {
      const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' }
      if (ctx.token !== '') headers.Authorization = `Bearer ${ctx.token}`
      const requestInit: RequestInit = { method: 'POST', headers, body: file }
      if (options.signal !== undefined) requestInit.signal = options.signal
      let response: Response
      try {
        response = await ctx.fetchImpl(uploadUrl(ctx, file), requestInit)
      } catch (error) {
        // A cancelled request keeps its original error so callers can detect aborts.
        if (options.signal?.aborted === true) throw error
        throw new ApiError({
          status: 0,
          code: NETWORK_FAILED,
          message: 'the request failed before a response arrived',
        })
      }
      if (response.status === 401) ctx.onUnauthorized?.()
      const raw = await response.text()
      if (!response.ok) throw uploadErrorOf(response, raw)
      let parsed: unknown
      try {
        parsed = JSON.parse(raw) as unknown
      } catch {
        throw new ApiError({
          status: response.status,
          code: INVALID_RESPONSE,
          message: 'response body was not valid JSON',
          details: raw,
        })
      }
      const result = AttachmentSchema.safeParse(parsed)
      if (!result.success) {
        throw new ApiError({
          status: response.status,
          code: INVALID_RESPONSE,
          message: 'response body failed the protocol schema',
          details: result.error.issues,
        })
      }
      return result.data
    },

    /** GET /uploads/:id — the stored attachment metadata; 404 when unknown. */
    getUpload(id: string, options: RequestOptions = {}): Promise<Attachment> {
      return fetchResource(
        ctx,
        AttachmentSchema,
        'GET',
        `/api/v1/uploads/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** DELETE /uploads/:id — 409 when a message already references it (R28). */
    deleteUpload(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/uploads/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },
  }
}

export type UploadsApi = ReturnType<typeof createUploadsApi>
