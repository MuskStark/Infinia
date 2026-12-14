import type { WorkflowGraph } from '@infinia/v2-protocol'

import type { ApiContext } from './http.js'

/**
 * Test-only helpers for the API tests: a recording fake fetch plus response
 * builders. Pure — no test framework imports, so both `*.test.ts` files and
 * future consumers can use it without pulling vitest in.
 */

/**
 * A minimal shape-valid workflow graph (S-10 §图模型): one `start` node with a
 * single string run-input field and zero edges. A fresh object per call so
 * tests never share mutable fixture state.
 */
export function validGraph(): WorkflowGraph {
  return {
    nodes: [
      {
        id: 'start',
        type: 'start',
        inputs: [{ id: 'path', type: 'string', label: '文件', required: true }],
      },
    ],
    edges: [],
  }
}

export interface RecordedRequest {
  url: URL
  method: string
  headers: Record<string, string>
  /** Set when the request carried a string/JSON body. */
  bodyText: string | null
  /** Set when the request carried a multipart FormData body. */
  form: FormData | null
  signal: AbortSignal | null
}

export function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Build the S-15 error envelope response `{error:{code,message,details}}`. */
export function envelopeError(
  status: number,
  code: string,
  message: string,
  details?: unknown,
): Response {
  const error: Record<string, unknown> = { code, message }
  if (details !== undefined) error.details = details
  return jsonResponse(status, { error })
}

export function textResponse(status: number, body: string, contentType: string): Response {
  return new Response(body, { status, headers: { 'Content-Type': contentType } })
}

/** A fetch that records every request and answers from `handler`. */
export function recordingFetch(
  handler: (request: RecordedRequest) => Response,
): { fetch: typeof fetch; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = []
  const fake: typeof fetch = async (input, init) => {
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value
    })
    const body = init?.body
    const recorded: RecordedRequest = {
      url: new URL(String(input)),
      method: init?.method ?? 'GET',
      headers,
      bodyText: typeof body === 'string' ? body : null,
      form: body instanceof FormData ? body : null,
      signal: init?.signal ?? null,
    }
    requests.push(recorded)
    return handler(recorded)
  }
  return { fetch: fake, requests }
}

const DEFAULT_BASE_URL = 'http://127.0.0.1:8787'

export function apiContext(
  handler: (request: RecordedRequest) => Response,
  overrides: Partial<Omit<ApiContext, 'fetchImpl'>> = {},
): { ctx: ApiContext; requests: RecordedRequest[] } {
  const { fetch, requests } = recordingFetch(handler)
  return {
    ctx: {
      fetchImpl: fetch,
      baseUrl: DEFAULT_BASE_URL,
      token: 't0k3n',
      onUnauthorized: undefined,
      ...overrides,
    },
    requests,
  }
}
