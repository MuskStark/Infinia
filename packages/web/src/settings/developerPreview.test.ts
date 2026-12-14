/*
 * 〔2026-12-14 补 · 预发布版本〕the developer-preview predicate: the house
 * prerelease form `X.Y.Z-preview.N` is what the About line and the update
 * panel present as a Developer Preview; other strings (stable versions,
 * local build markers like `9.9.9-test`) are not.
 */
import { describe, expect, it } from 'vitest'

import { isDeveloperPreview } from './developerPreview.js'

describe('isDeveloperPreview', () => {
  it('matches the house prerelease form', () => {
    expect(isDeveloperPreview('0.1.0-preview.1')).toBe(true)
    expect(isDeveloperPreview('0.1.0-preview.12')).toBe(true)
  })

  it('does not match stable versions, other prereleases or junk', () => {
    expect(isDeveloperPreview('0.1.0')).toBe(false)
    expect(isDeveloperPreview('0.1.0-rc.1')).toBe(false)
    expect(isDeveloperPreview('9.9.9-test')).toBe(false)
    expect(isDeveloperPreview('')).toBe(false)
    expect(isDeveloperPreview('not a version')).toBe(false)
  })
})
