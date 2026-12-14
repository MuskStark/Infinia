// Interface font scale (F4.7 appearance, three tiers for now): the persisted
// choice must land as html[data-font-scale] so the web stylesheet's tier
// overrides pick it up.
import { beforeEach, describe, expect, it } from 'vitest'

import { applyFontScale, initFontScale, useFontScaleStore } from './fontScale.js'

beforeEach(() => {
  delete document.documentElement.dataset.fontScale
  useFontScaleStore.getState().setFontScale('default')
})

describe('font scale store', () => {
  it('marks the document root with the active tier', () => {
    applyFontScale('large')
    expect(document.documentElement.dataset.fontScale).toBe('large')
    applyFontScale('xlarge')
    expect(document.documentElement.dataset.fontScale).toBe('xlarge')
    applyFontScale('default')
    expect(document.documentElement.dataset.fontScale).toBe('default')
  })

  it('keeps the document in sync with store changes and persists', () => {
    const stop = initFontScale()
    try {
      useFontScaleStore.getState().setFontScale('large')
      expect(document.documentElement.dataset.fontScale).toBe('large')
      expect(localStorage.getItem('infinia.fontScale')).toContain('large')
    } finally {
      stop()
    }
  })
})
