import { describe, expect, it } from 'vitest'

import { normalizeEmailAddress, normalizeOptionalText } from './addresses.js'

/** R6/R14 normalization: trim + lowercase + `@` required; blank text trims to null. */

describe('normalizeEmailAddress', () => {
  it('trims, lowercases and keeps a valid address', () => {
    expect(normalizeEmailAddress('  CAROL@X.COM ')).toBe('carol@x.com')
  })

  it('answers null for blank or @-less values', () => {
    expect(normalizeEmailAddress('   ')).toBeNull()
    expect(normalizeEmailAddress('not-an-email')).toBeNull()
  })
})

describe('normalizeOptionalText', () => {
  it('trims text and trims blank values to null', () => {
    expect(normalizeOptionalText('  Alice  ')).toBe('Alice')
    expect(normalizeOptionalText('   ')).toBeNull()
  })
})
