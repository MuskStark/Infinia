// Locale parity guard: both bundles must expose exactly the same flat keys,
// otherwise a language switch would silently show raw keys.
import { describe, expect, it } from 'vitest'
import en from './locales/en.js'
import zh from './locales/zh.js'

describe('locale resources', () => {
  it('zh and en expose the same key set', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it('values are non-empty strings', () => {
    for (const bundle of [zh, en]) {
      for (const [key, value] of Object.entries(bundle)) {
        expect(typeof value).toBe('string')
        expect(value.length).toBeGreaterThan(0)
        expect(key.startsWith('app.') || key.startsWith('page.')).toBe(true)
      }
    }
  })
})
