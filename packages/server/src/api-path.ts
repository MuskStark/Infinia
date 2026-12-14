/**
 * API-path test shared by the bearer hook, the static host and the not-found
 * handler. The router decodes a request path before it matches a route, so
 * `/%61pi/v1/sessions` reaches the same handler as `/api/v1/sessions`; a test
 * on the raw URL saw a non-API path there and answered anonymously. The
 * pathname is percent-decoded first, and a path that cannot be decoded counts
 * as an API path: an unverifiable request stays behind the token.
 */
export function isApiRequestPath(url: string): boolean {
  const queryAt = url.indexOf('?')
  const pathname = queryAt === -1 ? url : url.slice(0, queryAt)
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return true
  }
  return decoded.startsWith('/api/')
}
