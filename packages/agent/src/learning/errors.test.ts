import { type LearningResponse } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { learningErrorFromResponse } from './errors.js'

/**
 * The HTTP-level error classification (specs/happylearning R16): 3xx is a
 * session expiry naming the status and only the Location host; other
 * non-2xx is a platform HTTP error with the status; 2xx classifies as null.
 */

function responseOf(status: number, headers: Record<string, string> = {}, body = ''): LearningResponse {
  return { status, headers, body }
}

describe('learningErrorFromResponse (R16)', () => {
  it('returns null across the 2xx range', () => {
    expect(learningErrorFromResponse(responseOf(200))).toBeNull()
    expect(learningErrorFromResponse(responseOf(204))).toBeNull()
    expect(learningErrorFromResponse(responseOf(299))).toBeNull()
  })

  it('classifies a 3xx as SESSION_EXPIRED with the status and the Location host only', () => {
    const error = learningErrorFromResponse(responseOf(302, { location: 'https://sso.example.com:8443/cas/login?next=%2Fportal' }))
    expect(error?.code).toBe('SESSION_EXPIRED')
    expect(error?.message).toContain('302')
    expect(error?.message).toContain('sso.example.com')
    expect(error?.message).not.toContain(':8443')
    expect(error?.message).not.toContain('/cas/login')
    expect(error?.message).not.toContain('next=')
  })

  it('looks the Location header up case-insensitively', () => {
    const error = learningErrorFromResponse(responseOf(301, { Location: 'https://login.example.com/auth' }))
    expect(error?.code).toBe('SESSION_EXPIRED')
    expect(error?.message).toContain('login.example.com')
  })

  it('still classifies a 3xx without a parsable Location as SESSION_EXPIRED', () => {
    const withoutHeader = learningErrorFromResponse(responseOf(303))
    expect(withoutHeader?.code).toBe('SESSION_EXPIRED')
    expect(withoutHeader?.message).toContain('303')
    const relative = learningErrorFromResponse(responseOf(302, { location: '/login' }))
    expect(relative?.code).toBe('SESSION_EXPIRED')
    expect(relative?.message).not.toContain('/login')
  })

  it('classifies other non-2xx as PLATFORM_HTTP_ERROR with the status', () => {
    for (const status of [199, 400, 404, 500, 503]) {
      const error = learningErrorFromResponse(responseOf(status))
      expect(error?.code).toBe('PLATFORM_HTTP_ERROR')
      expect(error?.message).toContain(String(status))
    }
  })
})
