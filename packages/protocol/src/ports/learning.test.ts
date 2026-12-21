import { describe, expect, it } from 'vitest'

import { LearningError, LearningErrorCodes } from './learning.js'

/** The learning port's coded error (specs/happylearning R16): stable code, English message. */
describe('LearningError', () => {
  it('carries the given code and message', () => {
    const error = new LearningError('SESSION_EXPIRED', 'learning platform redirected (HTTP 302)')
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('LearningError')
    expect(error.code).toBe('SESSION_EXPIRED')
    expect(error.message).toBe('learning platform redirected (HTTP 302)')
  })

  it('exposes exactly the spec R16 code table', () => {
    expect([...LearningErrorCodes]).toEqual([
      'CONFIG_INVALID',
      'PASSKEY_MISSING_TOKEN',
      'LEARNING_NOT_CONFIGURED',
      'SESSION_EXPIRED',
      'PLATFORM_HTTP_ERROR',
      'PLATFORM_UNREACHABLE',
      'PLATFORM_BAD_JSON',
      'PLATFORM_REJECTED',
      'PROGRESS_MISSING',
    ])
  })
})
