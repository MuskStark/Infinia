/*
 * Same-origin API calls of the website (specs/website R26): JSON in and out,
 * the session cookie included, and the `X-Infinia-Request` marker on every
 * write so a cross-site form can never be mistaken for the site's own call.
 * A non-2xx answer becomes an {@link ApiError} carrying the envelope's code;
 * pages translate the code and never show the server's English message.
 */

export const REQUEST_MARKER = 'X-Infinia-Request'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  /**
   * The envelope's `details` — e.g. `{ path: 'email' }` for an `INVALID_BODY`
   * (specs/website E8: the line goes under that field) — or `undefined` when
   * the answer carried none. Kept verbatim: pages read {@link errorFieldOf}.
   */
  readonly details: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

/** The body field an error names (`details.path`), or `null` when it names none. */
export function errorFieldOf(error: unknown): string | null {
  if (!(error instanceof ApiError) || !isRecord(error.details)) return null
  const path = error.details.path
  return typeof path === 'string' && path !== '' ? path : null
}

interface ErrorEnvelope {
  error?: { code?: unknown; message?: unknown; details?: unknown }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null
  const text = await response.text()
  if (text === '') return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export interface ApiCallOptions {
  signal?: AbortSignal
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

async function request(method: Method, url: string, body?: unknown, options: ApiCallOptions = {}): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(method === 'GET' ? {} : { [REQUEST_MARKER]: '1' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  } catch (error) {
    // fetch rejects only on a network failure or an abort.
    throw new ApiError(0, 'NETWORK', error instanceof Error ? error.message : 'network failure')
  }
  const payload = await readBody(response)
  if (response.ok) return payload
  const envelope = isRecord(payload) ? (payload as ErrorEnvelope).error : undefined
  const code = isRecord(envelope) && typeof envelope.code === 'string' ? envelope.code : `HTTP_${response.status}`
  const message = isRecord(envelope) && typeof envelope.message === 'string' ? envelope.message : response.statusText
  throw new ApiError(response.status, code, message, isRecord(envelope) ? envelope.details : undefined)
}

export const api = {
  get: (url: string, options?: ApiCallOptions) => request('GET', url, undefined, options),
  post: (url: string, body: unknown = {}, options?: ApiCallOptions) => request('POST', url, body, options),
  patch: (url: string, body: unknown, options?: ApiCallOptions) => request('PATCH', url, body, options),
  delete: (url: string, options?: ApiCallOptions) => request('DELETE', url, undefined, options),
}
