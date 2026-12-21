import { describe, expect, it } from 'vitest'

import { ccMinusTo, normaliseAddresses, validateMessage } from './validate.js'

/**
 * Message validation (specs/mail R17, E4) and recipient normalisation
 * (R19, E9): first violation wins as the discriminated union; addresses
 * trim, de-duplicate case-insensitively keeping the smallest spelling and
 * sort case-insensitively; cc loses anyone already in to.
 */

const base = {
  subject: 'Hello',
  to: ['a@x.com'],
  cc: [] as string[],
  bcc: [] as string[],
  text: 'Body',
  html: '',
}

describe('validateMessage (R17, E4)', () => {
  it('accepts a complete message', () => {
    expect(validateMessage(base)).toBeNull()
  })

  it('accepts a message whose body is HTML only', () => {
    expect(validateMessage({ ...base, text: '', html: '<b>hi</b>' })).toBeNull()
  })

  it('requires a non-blank subject', () => {
    expect(validateMessage({ ...base, subject: '' })).toEqual({ kind: 'SUBJECT_REQUIRED' })
    expect(validateMessage({ ...base, subject: '   ' })).toEqual({ kind: 'SUBJECT_REQUIRED' })
  })

  it('rejects CR/LF in the subject naming the field (E4)', () => {
    expect(validateMessage({ ...base, subject: 'Hello\r\nBcc: x@y' })).toEqual({
      kind: 'HEADER_LINE_BREAK',
      field: 'subject',
    })
  })

  it('rejects CR or LF in any recipient class naming the field', () => {
    expect(validateMessage({ ...base, to: ['a@x.com\nBcc: b@y.com'] })).toEqual({
      kind: 'HEADER_LINE_BREAK',
      field: 'to',
    })
    expect(validateMessage({ ...base, cc: ['c@x.com\r'] })).toEqual({
      kind: 'HEADER_LINE_BREAK',
      field: 'cc',
    })
    expect(validateMessage({ ...base, bcc: ['d@x.com\n'] })).toEqual({
      kind: 'HEADER_LINE_BREAK',
      field: 'bcc',
    })
  })

  it('requires at least one recipient across to, cc and bcc', () => {
    expect(validateMessage({ ...base, to: [], cc: [] })).toEqual({ kind: 'RECIPIENTS_REQUIRED' })
    expect(validateMessage({ ...base, to: ['  '], cc: [], bcc: ['b@x'] })).toBeNull()
  })

  it('requires a plain text or an HTML body', () => {
    expect(validateMessage({ ...base, text: '  ', html: '' })).toEqual({
      kind: 'MESSAGE_BODY_REQUIRED',
    })
  })
})

describe('normaliseAddresses (R19, E9)', () => {
  it('trims, drops empties, dedupes case-insensitively and sorts', () => {
    expect(normaliseAddresses(['b@x', ' A@x ', 'a@x', '', 'b@x '])).toEqual(['A@x', 'b@x'])
  })

  it('keeps the lexicographically smallest original spelling', () => {
    expect(normaliseAddresses(['B@X', 'b@X'])).toEqual(['B@X'])
    expect(normaliseAddresses(['b@x', 'B@X'])).toEqual(['B@X'])
  })

  it('sorts case-insensitively across mixed case', () => {
    expect(normaliseAddresses(['z@x', 'M@x', 'a@x'])).toEqual(['a@x', 'M@x', 'z@x'])
  })

  it('answers an empty list for no usable input', () => {
    expect(normaliseAddresses([])).toEqual([])
    expect(normaliseAddresses(['', '   '])).toEqual([])
  })
})

describe('ccMinusTo (E9)', () => {
  it('drops cc members that are in to, case-insensitively', () => {
    expect(ccMinusTo(['b@x', 'A@x', 'a@x', 'c@x'], ['B@x'])).toEqual(['A@x', 'c@x'])
  })

  it('normalises the remainder', () => {
    expect(ccMinusTo([' C@x ', 'c@X'], [])).toEqual(['C@x'])
    expect(ccMinusTo([], ['a@x'])).toEqual([])
  })
})
