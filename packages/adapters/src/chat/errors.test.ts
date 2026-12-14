import { describe, expect, it } from 'vitest'

import {
  classifyUpstreamFailure,
  errorMessageFromBody,
  messageIndicatesContextOverflow,
  redact,
  UpstreamError,
  UpstreamErrorCodes,
  wrapNetworkError,
} from './errors.js'
import { parseRetryAfterHeader } from './fetch-like.js'

// S-06 上游错误码表 / R7: classification primitives and key hygiene.

describe('upstream error classification', () => {
  it('exposes exactly the four S-06 codes', () => {
    expect(UpstreamErrorCodes).toEqual([
      'UPSTREAM_AUTH_FAILED',
      'UPSTREAM_RATE_LIMITED',
      'UPSTREAM_CONTEXT_OVERFLOW',
      'UPSTREAM_PROVIDER_FAILED',
    ])
  })

  it('classifies auth, rate limit, overflow and generic failures', () => {
    expect(classifyUpstreamFailure({ status: 401, message: 'bad key' }).code).toBe('UPSTREAM_AUTH_FAILED')
    expect(classifyUpstreamFailure({ status: 403, message: 'denied' }).code).toBe('UPSTREAM_AUTH_FAILED')
    expect(
      classifyUpstreamFailure({ status: 401, message: 'm', errorType: 'authentication_error' }).code,
    ).toBe('UPSTREAM_AUTH_FAILED')
    const rate = classifyUpstreamFailure({ status: 429, message: 'slow down', retryAfterMs: 1500 })
    expect(rate.code).toBe('UPSTREAM_RATE_LIMITED')
    expect(rate.retryable).toBe(true)
    expect(rate.retryAfterMs).toBe(1500)
    expect(classifyUpstreamFailure({ status: 429, message: 'm', errorType: 'RESOURCE_EXHAUSTED' }).code).toBe(
      'UPSTREAM_RATE_LIMITED',
    )
    const overflow = classifyUpstreamFailure({ status: 400, message: 'prompt is too long: 1 tokens > 0 maximum' })
    expect(overflow.code).toBe('UPSTREAM_CONTEXT_OVERFLOW')
    expect(overflow.retryable).toBe(false)
    const server = classifyUpstreamFailure({ status: 503, message: 'unavailable' })
    expect(server.code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect(server.retryable).toBe(true)
    const badRequest = classifyUpstreamFailure({ status: 400, message: 'schema invalid' })
    expect(badRequest.code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect(badRequest.retryable).toBe(false)
  })

  it('detects overflow markers case-insensitively', () => {
    expect(messageIndicatesContextOverflow('Prompt Is Too Long: 10 > 5')).toBe(true)
    expect(messageIndicatesContextOverflow('CONTEXT_LENGTH_EXCEEDED')).toBe(true)
    expect(messageIndicatesContextOverflow('just a bad schema')).toBe(false)
  })

  it('E14b: redacts the API key from network error messages', () => {
    const wrapped = wrapNetworkError(new Error('request to upstream failed (apiKey=sk-super-secret)'), 'sk-super-secret')
    expect(wrapped.code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect(wrapped.retryable).toBe(true)
    expect(wrapped.message).not.toContain('sk-super-secret')
    expect(wrapped.message).toContain('***')
    expect(redact('a sk-x b sk-x c', 'sk-x')).toBe('a *** b *** c')
    expect(redact('untouched', undefined)).toBe('untouched')
  })

  it('parses Retry-After seconds and HTTP dates, rejecting junk', () => {
    expect(parseRetryAfterHeader('2', 1_000_000)).toBe(2000)
    expect(parseRetryAfterHeader('0', 5)).toBe(0)
    const future = new Date(Date.now() + 60_000).toUTCString()
    expect(parseRetryAfterHeader(future, Date.now())).toBeGreaterThan(55_000)
    expect(parseRetryAfterHeader('soon', 0)).toBeNull()
    expect(parseRetryAfterHeader(null, 0)).toBeNull()
  })

  it('extracts vendor error messages from JSON bodies, falling back to raw text', () => {
    expect(errorMessageFromBody('{"error":{"message":"boom","type":"x"}}')).toBe('boom')
    expect(errorMessageFromBody('{"message":"plain"}')).toBe('plain')
    expect(errorMessageFromBody('<html>oops</html>')).toBe('<html>oops</html>')
  })

  it('UpstreamError carries optional Retry-After only when set', () => {
    const plain = new UpstreamError('UPSTREAM_PROVIDER_FAILED', 'x')
    expect(plain.retryAfterMs).toBeUndefined()
    expect(plain.retryable).toBe(false)
    const withRetry = new UpstreamError('UPSTREAM_RATE_LIMITED', 'x', { retryable: true, retryAfterMs: 5 })
    expect(withRetry.retryAfterMs).toBe(5)
  })
})
