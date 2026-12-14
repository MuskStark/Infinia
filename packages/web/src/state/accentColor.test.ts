// U2 accent colour store (specs/web/SPEC.md R71): the picked primary colour
// applies through the `--accent` custom property on the document root (the
// seam our theme.css already maps `--primary`/`--ring` through), so the whole
// app follows the Cherry 主题颜色 row. null = the token default (remove the
// inline override). Persisted locally like the theme store.
import { afterEach, describe, expect, it } from 'vitest'

import { applyAccentColor, normalizeHexColor, useAccentColorStore } from './accentColor.js'

afterEach(() => {
  useAccentColorStore.getState().setAccentColor(null)
  applyAccentColor(null)
  document.documentElement.style.removeProperty('--accent')
})

describe('accentColor', () => {
  it('normalises shorthand and lowercase hex to uppercase full form', () => {
    expect(normalizeHexColor('ef4444')).toBe('#EF4444')
    expect(normalizeHexColor('#0f8')).toBe('#00FF88')
    expect(normalizeHexColor('  #00b96b ')).toBe('#00B96B')
  })

  it('rejects non-hex input', () => {
    expect(normalizeHexColor('')).toBeNull()
    expect(normalizeHexColor('red')).toBeNull()
    expect(normalizeHexColor('#12345')).toBeNull()
  })

  it('applies the colour as --accent on the root', () => {
    applyAccentColor('#00B96B')
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#00B96B')
  })

  it('removing the colour clears the inline override', () => {
    applyAccentColor('#00B96B')
    applyAccentColor(null)
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('')
  })

  it('the store keeps the choice and applies it on set', () => {
    useAccentColorStore.getState().setAccentColor('#8B5CF6')
    expect(useAccentColorStore.getState().accentColor).toBe('#8B5CF6')
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#8B5CF6')
    useAccentColorStore.getState().setAccentColor(null)
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('')
  })
})
