import { describe, expect, it } from 'vitest'
import { errorMessage, en, zh } from './i18n.js'

describe('i18n dictionaries', () => {
  it('zh and en have exactly the same keys', () => {
    const zhKeys = Object.keys(zh).sort()
    const enKeys = Object.keys(en).sort()
    expect(zhKeys).toEqual(enKeys)
  })

  it('every value is non-empty in both dictionaries', () => {
    for (const dict of [zh, en]) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim().length, `key ${key}`).toBeGreaterThan(0)
      }
    }
  })

  it('errorMessage prefers the code entry and falls back with the code', () => {
    expect(errorMessage(zh, 'NOT_FOUND')).toBe(zh['NOT_FOUND'])
    const unknown = errorMessage(zh, 'TOTALLY_UNKNOWN')
    expect(unknown).toContain('TOTALLY_UNKNOWN')
    expect(unknown).toContain(zh['ERROR_GENERIC'])
  })
})
