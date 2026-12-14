import type { ZodType } from 'zod'
import { ErrorEnvelopeSchema } from '@infinia/v2-protocol'

import { ApiError, INVALID_RESPONSE, NETWORK_FAILED } from './errors.js'

/**
 * Request plumbing shared by every resource module (card F0.3): URL joining,
 * bearer auth, query building, envelope error mapping and schema-validated
 * response parsing. No I/O happens here — `fetch` always comes from
 * `ApiContext.fetchImpl`, injected by the caller of `createApi`.
 */

export interface ApiContext {
  fetchImpl: typeof fetch
  baseUrl: string
  /** Bearer token; the empty string sends no Authorization header at all. */
  token: string
  /** Invoked before the ApiError is thrown whenever a route answers 401. */
  onUnauthorized: (() => void) | undefined
}

/** Shared cursor/limit pagination of every list route (S-15 R5). */
export interface PageParams {
  cursor?: string | undefined
  limit?: number | undefined
}

/** Last argument of every API function; forwarded to the injected fetch. */
export interface RequestOptions {
  signal?: AbortSignal | undefined
}

type QueryValue = string | number | boolean | undefined

/** Build a `?a=1&b=x` suffix from defined entries only; booleans become 'true'/'false'. */
export function buildQuery(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const text = search.toString()
  return text === '' ? '' : `?${text}`
}

/** Keep a non-root base path: `http://h/base` + `/api/v1/x` still hits `/base/api/v1/x`. */
function joinUrl(baseUrl: string, path: string): URL {
  return new URL(`${baseUrl.replace(/\/+$/, '')}${path}`)
}

export interface AttemptInit {
  query?: string
  /** JSON request body; ignored when `form` is given. */
  body?: unknown
  /** Multipart body — sent as-is, never given a manual Content-Type header. */
  form?: FormData
  /** Only the health check skips Authorization (R1). */
  skipAuth?: boolean
}

type Method = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT'

async function send(
  ctx: ApiContext,
  method: Method,
  path: string,
  init: AttemptInit,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (!init.skipAuth && ctx.token !== '') headers.Authorization = `Bearer ${ctx.token}`
  let body: BodyInit | undefined
  if (init.form !== undefined) {
    body = init.form
  } else if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(init.body)
  }
  const url = joinUrl(ctx.baseUrl, path) + (init.query ?? '')
  const requestInit: RequestInit = { method, headers }
  if (body !== undefined) requestInit.body = body
  if (signal !== undefined) requestInit.signal = signal
  try {
    return await ctx.fetchImpl(url, requestInit)
  } catch (error) {
    // A cancelled request keeps its original error so callers can detect aborts.
    if (signal?.aborted === true) throw error
    throw new ApiError({
      status: 0,
      code: NETWORK_FAILED,
      message: 'the request failed before a response arrived',
    })
  }
}

/** Map a failure body to ApiError; non-JSON bodies still land in ApiError. */
async function errorOf(response: Response): Promise<ApiError> {
  const raw = await response.text()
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

async function request(
  ctx: ApiContext,
  method: Method,
  path: string,
  init: AttemptInit,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const response = await send(ctx, method, path, init, signal)
  if (response.status === 401) ctx.onUnauthorized?.()
  if (!response.ok) throw await errorOf(response)
  return response
}

function readJson(response: Response, raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    throw new ApiError({
      status: response.status,
      code: INVALID_RESPONSE,
      message: 'response body was not valid JSON',
      details: raw,
    })
  }
}

/** GET/POST/PUT/PATCH answering with a schema-validated resource body. */
export async function fetchResource<T>(
  ctx: ApiContext,
  schema: ZodType<T>,
  method: Method,
  path: string,
  init: AttemptInit = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await request(ctx, method, path, init, signal)
  const raw = await response.text()
  const parsed = readJson(response, raw)
  const result = schema.safeParse(parsed)
  if (!result.success) {
    throw new ApiError({
      status: response.status,
      code: INVALID_RESPONSE,
      message: 'response body failed the protocol schema',
      details: result.error.issues,
    })
  }
  return result.data
}

/**
 * fetchResource for the one route with a second success shape (S-07 R28,
 * card R6.5): when the response carries `pending.status` (the tools/call ask
 * answers 202), the body validates against `pending.schema`, otherwise
 * against the primary schema. Other callers keep using {@link fetchResource}.
 */
export async function fetchResourceOrPending<T, P>(
  ctx: ApiContext,
  schema: ZodType<T>,
  pending: { status: number; schema: ZodType<P> },
  method: Method,
  path: string,
  init: AttemptInit = {},
  signal?: AbortSignal,
): Promise<T | P> {
  const response = await request(ctx, method, path, init, signal)
  const raw = await response.text()
  const parsed = readJson(response, raw)
  const outcome =
    response.status === pending.status ? pending.schema.safeParse(parsed) : schema.safeParse(parsed)
  if (outcome.success) return outcome.data
  throw new ApiError({
    status: response.status,
    code: INVALID_RESPONSE,
    message: 'response body failed the protocol schema',
    details: outcome.error.issues,
  })
}

/** The 204 routes: anything other than an empty 204 is a contract violation. */
export async function fetchVoid(
  ctx: ApiContext,
  method: Method,
  path: string,
  init: AttemptInit = {},
  signal?: AbortSignal,
): Promise<void> {
  const response = await request(ctx, method, path, init, signal)
  if (response.status !== 204) {
    throw new ApiError({
      status: response.status,
      code: INVALID_RESPONSE,
      message: `expected an empty 204 response, got HTTP ${response.status}`,
    })
  }
}

/** The markdown export route (R19): raw text, no schema. */
export async function fetchText(
  ctx: ApiContext,
  path: string,
  init: AttemptInit = {},
  signal?: AbortSignal,
): Promise<string> {
  const response = await request(ctx, 'GET', path, init, signal)
  return response.text()
}
