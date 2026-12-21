import { describe, expect, it } from 'vitest'

import { parsePlaytime, redact } from './parse.js'

/**
 * The duration format (specs/happylearning R15) and the token redaction
 * (R7): `H:MM:SS` with two-digit minute/second fields below 60, and any
 * `m0biletoken=…` occurrence masked up to the next `;` or the end.
 */

describe('parsePlaytime (R15)', () => {
  it('maps the four spec examples', () => {
    expect(parsePlaytime('0:37:00')).toBe(2220)
    expect(parsePlaytime('1:01:01')).toBe(3661)
    expect(parsePlaytime('37:00')).toBeNull()
    expect(parsePlaytime('0:60:00')).toBeNull()
  })

  it('accepts any number of hour digits and rejects malformed fields', () => {
    expect(parsePlaytime('01:30:00')).toBe(5400)
    expect(parsePlaytime('12:00:59')).toBe(43259)
    expect(parsePlaytime('1:5:00')).toBeNull()
    expect(parsePlaytime('1:05:60')).toBeNull()
    expect(parsePlaytime('0:37')).toBeNull()
    expect(parsePlaytime(':37:00')).toBeNull()
    expect(parsePlaytime('-1:00:00')).toBeNull()
  })

  it('reads only strings', () => {
    expect(parsePlaytime(2220)).toBeNull()
    expect(parsePlaytime(null)).toBeNull()
    expect(parsePlaytime(undefined)).toBeNull()
    expect(parsePlaytime({})).toBeNull()
  })
})

describe('redact (R7)', () => {
  it('masks the token up to the next semicolon, case-insensitively on the name', () => {
    expect(redact('Cookie: m0biletoken=abc; JSESSIONID=x')).toBe('Cookie: m0biletoken=***; JSESSIONID=x')
    expect(redact('token m0BILETOKEN=zzz end')).toBe('token m0biletoken=***')
  })

  it('masks every occurrence and replaces the whole match with the canonical spelling', () => {
    expect(redact('m0biletoken=a;m0biletoken=b')).toBe('m0biletoken=***;m0biletoken=***')
    expect(redact('M0BILETOKEN=x?y;tail')).toBe('m0biletoken=***;tail')
  })

  it('leaves other text untouched', () => {
    expect(redact('no token here')).toBe('no token here')
    expect(redact('')).toBe('')
    // Letter O, not the digit 0 of `m0biletoken` — no match.
    expect(redact('mobiletoken=kept')).toBe('mobiletoken=kept')
    expect(redact('MOBILETOKEN=kept')).toBe('MOBILETOKEN=kept')
  })
})
