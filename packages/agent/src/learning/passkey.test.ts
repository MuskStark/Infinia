import { LearningError } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { normalizePasskey } from './passkey.js'

/**
 * The PASSKEY normalization (specs/happylearning R5): trim, strip a
 * case-insensitive `Cookie:` prefix, split on `;`, trim and drop empty
 * segments, join with `; ` — and the token is the `m0biletoken` segment's
 * value, matched case-insensitively; without it the normalization refuses.
 */

function learningErrorOf(fn: () => unknown): LearningError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(LearningError)
    return error as LearningError
  }
  throw new Error('expected the function to throw a LearningError')
}

describe('normalizePasskey (R5)', () => {
  it('trims, strips the Cookie: prefix and joins the kept segments with "; "', () => {
    const passkey = normalizePasskey('  Cookie: a=1; m0biletoken=tok123; b=2  ')
    expect(passkey.cookie).toBe('a=1; m0biletoken=tok123; b=2')
    expect(passkey.token).toBe('tok123')
  })

  it('strips the prefix case-insensitively', () => {
    expect(normalizePasskey('COOKIE: m0biletoken=ABC').cookie).toBe('m0biletoken=ABC')
    expect(normalizePasskey('cookie:m0biletoken=ABC').token).toBe('ABC')
  })

  it('trims each segment but keeps inner spacing verbatim', () => {
    const passkey = normalizePasskey('  a=1 ;  m0BILETOKEN=tok  ;  b = 2  ')
    expect(passkey.cookie).toBe('a=1; m0BILETOKEN=tok; b = 2')
    expect(passkey.token).toBe('tok')
  })

  it('drops empty segments', () => {
    const passkey = normalizePasskey('a=1;; ;m0biletoken=t;;b=2')
    expect(passkey.cookie).toBe('a=1; m0biletoken=t; b=2')
  })

  it('matches the token name case-insensitively and keeps the value verbatim', () => {
    expect(normalizePasskey('A=1; M0BILETOKEN=v9').token).toBe('v9')
    expect(normalizePasskey('m0biletoken=ab=cd').token).toBe('ab=cd')
  })

  it('takes the first token segment when several carry the name', () => {
    expect(normalizePasskey('m0biletoken=first; m0biletoken=second').token).toBe('first')
  })

  it('rejects a PASSKEY without a token value with PASSKEY_MISSING_TOKEN', () => {
    for (const raw of ['a=1; b=2', '', '   ', 'Cookie:', 'Cookie: a=1', 'm0biletoken=; a=1']) {
      const error = learningErrorOf(() => normalizePasskey(raw))
      expect(error.code).toBe('PASSKEY_MISSING_TOKEN')
    }
  })
})
