import { APICallError } from 'ai'

import { terminalBusinessErrorFromPayload } from './errors.js'
import { parseJson } from './json.js'

/**
 * R18 (2026-12-04 补): terminal business bodies at the fetch boundary.
 */

/**
 * An HTTP 2xx body of `{"success": false}` never becomes an SDK error — the
 * openai-compatible transport silently parses such a body into an empty stream
 * (verified against the installed SDK, 2026-12-04). This fetch-boundary check
 * applies to non-SSE JSON bodies only (SSE bytes are never inspected): the
 * body is fully consumed and re-wrapped, or rethrown as an `APICallError`
 * carrying the payload so the regular classification boundary
 * (`classifyAiSdkError`) decides terminality and message redaction.
 */
export async function surfaceBusinessBody(response: Response): Promise<Response> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!response.ok || contentType.includes('text/event-stream')) return response
  const text = await response.text()
  const payload = parseJson(text)
  if (payload === null || terminalBusinessErrorFromPayload(payload) === null) {
    return new Response(text, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }
  throw new APICallError({
    message: 'provider response carries a terminal business body',
    url: response.url,
    requestBodyValues: {},
    statusCode: response.status,
    responseBody: text,
    data: payload,
    isRetryable: false,
  })
}
